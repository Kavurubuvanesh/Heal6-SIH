"""
Heal6 Explainable AI (XAI) Engine - Phase 3
Implements Gradient-weighted Class Activation Mapping (Grad-CAM) for ConvNeXt.
Proves the AI's infection detection logic to clinicians via thermal activation heatmaps.
"""

import io
import base64
import numpy as np
import torch
from PIL import Image
import cv2

from app.ml_engine.inference import load_model, inference_transforms, device


class ConvNeXtGradCAM:
    """
    Grad-CAM engine hooked into the final feature stage of ConvNeXt-Tiny.
    Computes mathematical gradients of the infection score with respect to
    the deepest convolutional activations without leaking computation graphs.
    """

    def __init__(self, model=None):
        self.model = model if model is not None else load_model()
        self.gradients = None
        self.activations = None

    def generate_heatmap(self, pil_image: Image.Image, target_class_idx: int = 0) -> np.ndarray:
        """
        Calculates normalized 2D Grad-CAM heatmap array of shape (H, W) in range [0, 1].
        target_class_idx = 0 represents 'Abnormal(Ulcer)' / Active Infection.
        Registers hooks transiently so normal inference passes never retain extra tensors.
        """
        self.model.eval()
        self.gradients = None
        self.activations = None

        target_layer = self.model.features[-1]

        def forward_hook(module, inp, output):
            self.activations = output.detach().clone()

        def backward_hook(module, grad_input, grad_output):
            self.gradients = grad_output[0].detach().clone()

        fwd_handle = target_layer.register_forward_hook(forward_hook)
        bwd_handle = target_layer.register_full_backward_hook(backward_hook)

        try:
            rgb_image = pil_image.convert("RGB") if pil_image.mode != "RGB" else pil_image
            input_tensor = inference_transforms(rgb_image).unsqueeze(0).to(device)
            input_tensor.requires_grad_(True)

            outputs = self.model(input_tensor)
            score = outputs[0, target_class_idx]

            self.model.zero_grad(set_to_none=True)
            # Do NOT pass retain_graph=True so PyTorch immediately frees intermediate tensors
            score.backward()

            if self.gradients is None or self.activations is None:
                return np.zeros((pil_image.size[1], pil_image.size[0]), dtype=np.float32)

            # Global average pooling of gradients across spatial dimensions [1, 768, 7, 7] -> [768]
            pooled_gradients = torch.mean(self.gradients, dim=[0, 2, 3])

            # Out-of-place weighted combination across all 768 channels
            weighted_activations = self.activations[0] * pooled_gradients[:, None, None]
            heatmap = torch.sum(weighted_activations, dim=0).cpu().numpy()
        finally:
            fwd_handle.remove()
            bwd_handle.remove()
            self.gradients = None
            self.activations = None

        heatmap = np.maximum(heatmap, 0)
        max_val = float(np.max(heatmap))
        if max_val > 1e-8:
            heatmap = heatmap / max_val
        else:
            heatmap = np.zeros_like(heatmap)

        orig_w, orig_h = pil_image.size
        heatmap = cv2.resize(heatmap, (orig_w, orig_h), interpolation=cv2.INTER_CUBIC)
        return np.clip(heatmap, 0.0, 1.0)


_gradcam_engine = None


def get_gradcam_engine():
    global _gradcam_engine
    if _gradcam_engine is None:
        _gradcam_engine = ConvNeXtGradCAM()
    return _gradcam_engine


def generate_explainability_report(
    pil_image: Image.Image,
    target_class_idx: int = 0,
    ulcer_probability: float | None = None,
) -> dict:
    """
    Takes a clinical PIL image, generates Grad-CAM heatmaps, blends with photograph,
    and returns Base64 data URLs along with pixel and normalized [0..1] hot-spot coordinates.
    Peak intensity is calibrated by actual ulcer probability so intact skin never reports 100% red focus.
    """
    orig_w, orig_h = pil_image.size
    engine = get_gradcam_engine()
    raw_heatmap = engine.generate_heatmap(pil_image, target_class_idx=target_class_idx)

    if float(np.max(raw_heatmap)) <= 1e-8:
        return {
            "available": False,
            "gradcam_heatmap_base64": "",
            "gradcam_overlay_base64": "",
            "peak_intensity": 0.0,
            "hotspot_x": 0,
            "hotspot_y": 0,
            "normalized_x": 0.0,
            "normalized_y": 0.0,
            "hotspot_coordinates": {},
            "clinical_focus": "Grad-CAM gradients unavailable for this image",
        }

    prob_scale = 1.0 if ulcer_probability is None else float(np.clip(ulcer_probability, 0.0, 1.0))
    calibrated_heatmap = np.clip(raw_heatmap * prob_scale, 0.0, 1.0)

    heatmap_uint8 = (calibrated_heatmap * 255).astype(np.uint8)
    heatmap_color = cv2.applyColorMap(heatmap_uint8, cv2.COLORMAP_JET)
    heatmap_color_rgb = cv2.cvtColor(heatmap_color, cv2.COLOR_BGR2RGB)

    original_np = np.array(pil_image.convert('RGB'))
    if original_np.shape[:2] != heatmap_color_rgb.shape[:2]:
        original_np = cv2.resize(original_np, (heatmap_color_rgb.shape[1], heatmap_color_rgb.shape[0]))

    alpha = 0.50 if prob_scale >= 0.35 else 0.25
    blended = cv2.addWeighted(original_np, 1 - alpha, heatmap_color_rgb, alpha, 0)

    _, max_val, _, max_loc = cv2.minMaxLoc(calibrated_heatmap)
    hotspot_x, hotspot_y = int(max_loc[0]), int(max_loc[1])
    norm_x = round(hotspot_x / max(1, orig_w), 3)
    norm_y = round(hotspot_y / max(1, orig_h), 3)

    heat_pil = Image.fromarray(heatmap_color_rgb)
    heat_buf = io.BytesIO()
    heat_pil.save(heat_buf, format="PNG")
    heatmap_base64 = f"data:image/png;base64,{base64.b64encode(heat_buf.getvalue()).decode('utf-8')}"

    blend_pil = Image.fromarray(blended)
    blend_buf = io.BytesIO()
    blend_pil.save(blend_buf, format="JPEG", quality=86)
    overlay_base64 = f"data:image/jpeg;base64,{base64.b64encode(blend_buf.getvalue()).decode('utf-8')}"

    focus_label = (
        "Erythematous margin & suspected ulcer focus"
        if prob_scale >= 0.5
        else "Low ulcer activation (benign/intact skin pattern)"
    )

    return {
        "gradcam_heatmap_base64": heatmap_base64,
        "gradcam_overlay_base64": overlay_base64,
        "peak_intensity": round(float(max_val), 4),
        "hotspot_x": hotspot_x,
        "hotspot_y": hotspot_y,
        "normalized_x": norm_x,
        "normalized_y": norm_y,
        "hotspot_coordinates": {
            "x": hotspot_x,
            "y": hotspot_y,
            "normalized_x": norm_x,
            "normalized_y": norm_y
        },
        "clinical_focus": focus_label
    }