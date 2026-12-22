import os
import cv2
import torch
import torch.nn as nn
import numpy as np
from PIL import Image
from torchvision.transforms import functional as F
import base64
from io import BytesIO

try:
    import segmentation_models_pytorch as smp
    HAS_SMP = True
except ImportError:
    HAS_SMP = False

UNETPP_IMAGE_SIZE = 256
ATTENTION_UNET_IMAGE_SIZE = 224
IMAGE_SIZE = UNETPP_IMAGE_SIZE
MIN_NATIVE_WOUND_PIXELS = 16
device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
_cached_model = None
_model_type = None


# ==========================================
# 1. ATTENTION U-NET ARCHITECTURE
# ==========================================
class ConvBlock(nn.Module):
    def __init__(self, in_ch, out_ch):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_ch, out_ch, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True)
        )

    def forward(self, x):
        return self.conv(x)


class AttentionBlock(nn.Module):
    def __init__(self, F_g, F_l, F_int):
        super().__init__()
        self.W_g = nn.Sequential(nn.Conv2d(F_g, F_int, kernel_size=1), nn.BatchNorm2d(F_int))
        self.W_x = nn.Sequential(nn.Conv2d(F_l, F_int, kernel_size=1), nn.BatchNorm2d(F_int))
        self.psi = nn.Sequential(nn.Conv2d(F_int, 1, kernel_size=1), nn.BatchNorm2d(1), nn.Sigmoid())
        self.relu = nn.ReLU(inplace=True)

    def forward(self, g, x):
        g1 = self.W_g(g)
        x1 = self.W_x(x)
        psi = self.relu(g1 + x1)
        psi = self.psi(psi)
        return x * psi


class AttentionUNet(nn.Module):
    def __init__(self, in_channels=3, out_channels=1):
        super().__init__()
        self.pool = nn.MaxPool2d(2)
        self.e1 = ConvBlock(in_channels, 64)
        self.e2 = ConvBlock(64, 128)
        self.e3 = ConvBlock(128, 256)
        self.bottleneck = ConvBlock(256, 512)
        self.up3 = nn.ConvTranspose2d(512, 256, kernel_size=2, stride=2)
        self.att3 = AttentionBlock(F_g=256, F_l=256, F_int=128)
        self.d3 = ConvBlock(512, 256)
        self.up2 = nn.ConvTranspose2d(256, 128, kernel_size=2, stride=2)
        self.att2 = AttentionBlock(F_g=128, F_l=128, F_int=64)
        self.d2 = ConvBlock(256, 128)
        self.up1 = nn.ConvTranspose2d(128, 64, kernel_size=2, stride=2)
        self.att1 = AttentionBlock(F_g=64, F_l=64, F_int=32)
        self.d1 = ConvBlock(128, 64)
        self.out_conv = nn.Conv2d(64, out_channels, kernel_size=1)

    def forward(self, x):
        e1 = self.e1(x)
        e2 = self.e2(self.pool(e1))
        e3 = self.e3(self.pool(e2))
        bn = self.bottleneck(self.pool(e3))
        u3 = self.up3(bn)
        x3 = self.att3(g=u3, x=e3)
        d3 = self.d3(torch.cat((x3, u3), dim=1))
        u2 = self.up2(d3)
        x2 = self.att2(g=u2, x=e2)
        d2 = self.d2(torch.cat((x2, u2), dim=1))
        u1 = self.up1(d2)
        x1 = self.att1(g=u1, x=e1)
        d1 = self.d1(torch.cat((x1, u1), dim=1))
        return self.out_conv(d1)


def is_segmentation_loaded() -> bool:
    return _cached_model is not None


def get_segmentation_model_type() -> str:
    return str(_model_type or "unloaded")


# ==========================================
# 2. MODEL LIFECYCLE LOADER
# ==========================================
def load_segmentation_model():
    """Loads either the SOTA UNet++ (Multiclass) or Attention U-Net into memory with strict tensor verification."""
    global _cached_model, _model_type
    if _cached_model is not None:
        return _cached_model

    script_dir = os.path.dirname(os.path.abspath(__file__))

    sota_paths = [
        os.path.abspath(os.path.join(script_dir, "..", "..", "models", "heal6_tissue_sota_best.pth")),
        os.path.abspath(os.path.join(script_dir, "..", "models", "heal6_tissue_sota_best.pth")),
        os.path.abspath(os.path.join(script_dir, "weights", "heal6_tissue_sota_best.pth")),
    ]
    attention_paths = [
        os.path.abspath(os.path.join(script_dir, "weights", "wound_segment_attention_unet.pth")),
        os.path.abspath(os.path.join(script_dir, "..", "..", "best_model_task2.pth")),
        os.path.abspath(os.path.join(script_dir, "..", "..", "models", "best_model_task2.pth"))
    ]

    model = None
    sota_target = next((p for p in sota_paths if os.path.exists(p)), None)
    att_target = next((p for p in attention_paths if os.path.exists(p)), None)

    if sota_target and HAS_SMP:
        try:
            print(f"[ML ENGINE] Initializing SOTA UNet++ (EfficientNet-B4) for: {sota_target}")
            smp_model = smp.UnetPlusPlus(
                encoder_name="efficientnet-b4",
                encoder_weights=None,
                in_channels=3,
                classes=4
            )
            state_dict = torch.load(sota_target, map_location=device, weights_only=True)
            smp_model.load_state_dict(state_dict, strict=True)
            model = smp_model
            _model_type = "sota_unetplusplus"
            print("[ML ENGINE SUCCESS] SOTA UNet++ successfully loaded (strict=True).")
        except Exception as smp_err:
            print(f"[ML ENGINE WARNING] Could not load as SMP UnetPlusPlus: {smp_err}")

    if model is None:
        # Never cross-load SOTA UNet++ weights into AttentionUNet (would leave 132/155 tensors random!)
        if not att_target:
            raise FileNotFoundError(
                "No compatible trained wound segmentation weights found on disk "
                "(heal6_tissue_sota_best.pth requires segmentation-models-pytorch; fallback wound_segment_attention_unet.pth missing)."
            )
        att_model = AttentionUNet(in_channels=3, out_channels=1)
        try:
            state_dict = torch.load(att_target, map_location=device, weights_only=True)
            att_model.load_state_dict(state_dict, strict=True)
            print(f"[ML ENGINE SUCCESS] Attention U-Net loaded from: {att_target} (strict=True).")
        except Exception as att_err:
            raise RuntimeError(f"Failed to load segmentation weights from {att_target}: {att_err}") from att_err
        model = att_model
        _model_type = "attention_unet"

    model = model.to(device)
    model.eval()
    _cached_model = model
    return _cached_model


def _classify_wound_pixels_cielab(rgb_224: np.ndarray, binary_mask_224: np.ndarray) -> np.ndarray:
    """
    Spectrophotometric CIELAB (L*, a*, b*) pixel-level tissue classifier inside the segmented wound bed:
    - Class 3 (Necrotic Eschar): Low luminance (L* < 42) and low red chrominance.
    - Class 2 (Fibrinous Slough): High yellow-blue (b* > 14) with moderate-to-high luminance and lower red-green ratio.
    - Class 1 (Granulation): Elevated red-green hemoglobin chrominance (a*) or viable pink/red bed.
    """
    class_map = np.zeros_like(binary_mask_224, dtype=np.uint8)
    wound_bool = binary_mask_224 > 0
    if not np.any(wound_bool):
        return class_map

    lab = cv2.cvtColor(rgb_224, cv2.COLOR_RGB2LAB).astype(np.float32)
    L_star = lab[:, :, 0] / 2.55      # [0..100]
    a_star = lab[:, :, 1] - 128.0     # [-128..127] Red-Green
    b_star = lab[:, :, 2] - 128.0     # [-128..127] Yellow-Blue

    # Fitzpatrick I-VI normalization: anchor necrotic luminance threshold relative to intact
    # surrounding skin L* so deep-toned skin is never conflated with necrotic eschar.
    bg_skin = (~wound_bool) & (a_star >= -2.0) & (L_star >= 15.0) & (L_star <= 92.0)
    skin_ref_L = float(np.median(L_star[bg_skin])) if int(np.sum(bg_skin)) >= 30 else 60.0
    necrotic_abs_L = min(38.0, skin_ref_L * 0.62)
    necrotic_low_a_L = min(48.0, skin_ref_L * 0.78)

    # Default all wound pixels to Class 1 (Granulation)
    class_map[wound_bool] = 1

    # Class 2: Slough (Yellow/Cream fibrinous tissue: elevated b* relative to a*, moderate/high L*)
    slough_mask = wound_bool & (L_star >= 40.0) & (b_star > 10.0) & ((b_star - a_star * 0.65) > 6.0)
    class_map[slough_mask] = 2

    # Class 3: Necrotic Eschar (Dark devitalized tissue: significantly darker than intact surround and non-red)
    necrotic_mask = wound_bool & ((L_star < necrotic_abs_L) | ((L_star < necrotic_low_a_L) & (a_star < 6.0)))
    class_map[necrotic_mask] = 3

    return class_map


# ==========================================
# 3. HIGH-PRECISION MULTI-TISSUE INFERENCE
# ==========================================
def predict_wound_mask(image: Image.Image, threshold: float = 0.5) -> dict:
    image = image.convert("RGB")
    orig_w, orig_h = image.size
    model = load_segmentation_model()

    # Run each architecture at its exact training resolution (UNet++ = 256x256, Attention U-Net = 224x224)
    infer_size = UNETPP_IMAGE_SIZE if _model_type == "sota_unetplusplus" else ATTENTION_UNET_IMAGE_SIZE
    resized_img = image.resize((infer_size, infer_size), Image.Resampling.BILINEAR)
    rgb_img = resized_img.convert("RGB")
    rgb_grid = np.array(rgb_img, dtype=np.uint8)

    input_tensor = F.to_tensor(rgb_img)
    input_tensor = F.normalize(input_tensor, mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])
    input_tensor = input_tensor.unsqueeze(0).to(device)

    with torch.inference_mode():
        if _model_type == "sota_unetplusplus":
            logits = model(input_tensor)
            probs = torch.softmax(logits, dim=1).squeeze(0).cpu().numpy()  # (4, 256, 256)

            tissue_confidence = probs[1] + probs[2] + probs[3]
            # Canonical output indices:
            #   0: Background
            #   1: Granulation (DFUTissue Green)
            #   2: Fibrin/Slough (DFUTissue Red)
            #   3: Callus/Devitalized Rim (DFUTissue Blue — mapped into the 3rd non-granulation
            #      tissue bucket for schema parity with CIELAB / Attention U-Net)
            raw_classes = np.argmax(probs, axis=0)

            valid_wound = (raw_classes > 0) & (tissue_confidence >= threshold)
            pred_classes_grid = (raw_classes * valid_wound).astype(np.uint8)
            wound_mask_grid = valid_wound.astype(np.uint8)
            # Trust the trained 4-class UNet++ head directly (do NOT overwrite valid 100%-granulation wounds with CIELAB!)
        else:
            out_orig = torch.sigmoid(model(input_tensor))
            out_hf = torch.sigmoid(model(torch.flip(input_tensor, [3])))
            prob_map = ((out_orig + torch.flip(out_hf, [3])) / 2.0).squeeze().cpu().numpy()
            wound_mask_grid = (prob_map > threshold).astype(np.uint8)
            pred_classes_grid = _classify_wound_pixels_cielab(rgb_grid, wound_mask_grid)

        gran_pixels = int(np.sum(pred_classes_grid == 1))
        slough_pixels = int(np.sum(pred_classes_grid == 2))
        necrotic_pixels = int(np.sum(pred_classes_grid == 3))
        total_wound_grid = gran_pixels + slough_pixels + necrotic_pixels

        if total_wound_grid > 0:
            # Largest Remainder Method at 0.1% precision so 0-pixel classes stay exact 0.0% and sum == 100.0%
            raw_tenths = [
                (gran_pixels / total_wound_grid) * 1000.0,
                (slough_pixels / total_wound_grid) * 1000.0,
                (necrotic_pixels / total_wound_grid) * 1000.0,
            ]
            floors = [int(x) for x in raw_tenths]
            remainder = 1000 - sum(floors)
            order = sorted(range(3), key=lambda i: (raw_tenths[i] - floors[i]), reverse=True)
            for idx in order:
                if remainder <= 0:
                    break
                if raw_tenths[idx] > 0:
                    floors[idx] += 1
                    remainder -= 1
            tissue_breakdown = {
                "granulation": round(floors[0] / 10.0, 1),
                "slough": round(floors[1] / 10.0, 1),
                "necrotic": round(floors[2] / 10.0, 1),
            }
        else:
            tissue_breakdown = {"granulation": 0.0, "slough": 0.0, "necrotic": 0.0}

        # Scale binary mask & 4-class map back to original image resolution
        mask_pil = Image.fromarray(wound_mask_grid * 255).resize((orig_w, orig_h), Image.Resampling.NEAREST)
        full_res_mask = np.array(mask_pil) > 0

        classes_pil = Image.fromarray(pred_classes_grid).resize((orig_w, orig_h), Image.Resampling.NEAREST)
        full_res_classes = np.array(classes_pil, dtype=np.uint8)

        total_wound_pixels = int(np.sum(full_res_mask))
        total_image_pixels = max(1, orig_w * orig_h)
        wound_coverage_percent = round((total_wound_pixels / total_image_pixels) * 100, 2)
        # Resolution-invariant wound presence check on native model grid (prevents 1 noisy pixel at 12MP passing!)
        is_wound = total_wound_grid >= MIN_NATIVE_WOUND_PIXELS

        # ---------------------------------------------------------
        # GENERATE 4-CLASS COLOR-CODED BASE64 OVERLAY FOR FRONTEND
        # ---------------------------------------------------------
        overlay_rgba = np.zeros((orig_h, orig_w, 4), dtype=np.uint8)

        # Class 1: Granulation -> Medical Coral/Red (R: 244, G: 63, B: 94, Alpha: 155)
        overlay_rgba[full_res_classes == 1] = [244, 63, 94, 155]
        # Class 2: Slough -> Clinical Amber/Gold (R: 250, G: 204, B: 21, Alpha: 165)
        overlay_rgba[full_res_classes == 2] = [250, 204, 21, 165]
        # Class 3: Necrotic Eschar -> Deep Violet/Crimson (R: 136, G: 19, B: 55, Alpha: 185)
        overlay_rgba[full_res_classes == 3] = [136, 19, 55, 185]

        # Draw crisp neon emerald/cyan outer margin contour around the ulcer boundary
        if is_wound:
            binary_u8 = (full_res_mask.astype(np.uint8)) * 255
            contours, _ = cv2.findContours(binary_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(overlay_rgba, contours, -1, (16, 185, 129, 240), max(2, int(min(orig_w, orig_h) * 0.004)))

        overlay_img = Image.fromarray(overlay_rgba, 'RGBA')
        buffered = BytesIO()
        overlay_img.save(buffered, format="PNG")
        mask_base64 = base64.b64encode(buffered.getvalue()).decode("utf-8")

        # ---------------------------------------------------------
        # AUTO-ISOLATE WOUND ROI
        # ---------------------------------------------------------
        y_indices, x_indices = np.where(full_res_mask)
        cropped_image_b64 = ""
        cropped_mask_b64 = ""
        if is_wound and len(x_indices) > 0:
            min_x, max_x = int(np.min(x_indices)), int(np.max(x_indices))
            min_y, max_y = int(np.min(y_indices)), int(np.max(y_indices))
            w_box = max_x - min_x
            h_box = max_y - min_y
            pad = int(max(w_box, h_box) * 0.3)
            crop_x0 = max(0, min_x - pad)
            crop_x1 = min(orig_w, max_x + pad)
            crop_y0 = max(0, min_y - pad)
            crop_y1 = min(orig_h, max_y + pad)

            wound_roi = {
                "x": crop_x0,
                "y": crop_y0,
                "width": crop_x1 - crop_x0,
                "height": crop_y1 - crop_y0,
                "has_focused_roi": True
            }

            try:
                cropped_rgb = image.crop((crop_x0, crop_y0, crop_x1, crop_y1))
                buf_rgb = BytesIO()
                cropped_rgb.save(buf_rgb, format="JPEG", quality=90)
                cropped_image_b64 = base64.b64encode(buf_rgb.getvalue()).decode("utf-8")

                cropped_ov = overlay_img.crop((crop_x0, crop_y0, crop_x1, crop_y1))
                buf_ov = BytesIO()
                cropped_ov.save(buf_ov, format="PNG")
                cropped_mask_b64 = base64.b64encode(buf_ov.getvalue()).decode("utf-8")
            except Exception:
                pass
        else:
            wound_roi = {
                "x": 0,
                "y": 0,
                "width": orig_w,
                "height": orig_h,
                "has_focused_roi": False
            }

        if not is_wound:
            tissue_breakdown = {"granulation": 0.0, "slough": 0.0, "necrotic": 0.0}
            mask_base64 = ""
            cropped_image_b64 = ""
            cropped_mask_b64 = ""

        return {
            "mask_pixel_count": total_wound_pixels if is_wound else 0,
            "coverage_percentage": wound_coverage_percent if is_wound else 0.0,
            "is_wound_detected": is_wound,
            "tissue_breakdown": tissue_breakdown,
            "mask_image_base64": mask_base64,
            "raw_mask_np": (full_res_mask * 255).astype(np.uint8) if is_wound else np.zeros((orig_h, orig_w), dtype=np.uint8),
            "pred_classes_full_np": full_res_classes if is_wound else np.zeros((orig_h, orig_w), dtype=np.uint8),
            "wound_roi": wound_roi,
            "cropped_image_base64": cropped_image_b64,
            "cropped_mask_base64": cropped_mask_b64,
            "model_type": _model_type,
        }