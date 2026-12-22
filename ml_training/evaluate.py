"""
Heal6 Offline Clinical Model Evaluation Harness
================================================
Evaluates trained Task 1 (ConvNeXt-Tiny Ulcer Classifier), Task 2A (Attention U-Net),
and Task 2B (UNet++ EfficientNet-B4 DFUTissue 4-class) checkpoints on strictly unseen
validation/test cohorts with zero train-set leakage.
"""

import argparse
import os
import sys
from pathlib import Path
from typing import Dict

import numpy as np
import torch
from PIL import Image
from torch.utils.data import DataLoader, Subset
from torchvision import datasets, transforms

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Canonical DFUTissue palette mapping aligned to palette_colorCode.txt:
#   Red (255, 0, 0)   -> Fibrin / Slough   -> Class 2
#   Green (0, 255, 0) -> Granulation       -> Class 1
#   Blue (0, 0, 255)  -> Callus            -> Class 3
DFUTISSUE_COLOR_MAP = {
    (0, 0, 0): 0,
    (0, 255, 0): 1,
    (255, 0, 0): 2,
    (0, 0, 255): 3,
}
DFUTISSUE_CLASS_NAMES = ["Background", "Granulation", "Fibrin/Slough", "Callus"]


def evaluate_task1(dataset_dir: Path, val_only: bool = True, batch_size: int = 32) -> Dict:
    from app.ml_engine.inference import inference_transforms, load_model as load_convnext

    if not dataset_dir.exists():
        raise FileNotFoundError(f"Task 1 dataset directory not found: {dataset_dir}")

    model = load_convnext()
    model.eval()
    device = next(model.parameters()).device

    full_ds = datasets.ImageFolder(root=str(dataset_dir), transform=inference_transforms)
    if val_only:
        total_size = len(full_ds)
        train_size = int(0.8 * total_size)
        torch.manual_seed(42)
        indices = torch.randperm(total_size).tolist()
        eval_ds = Subset(full_ds, indices[train_size:])
        split_name = "unseen_val_20pct_seed42"
    else:
        eval_ds = full_ds
        split_name = "full_folder"

    loader = DataLoader(eval_ds, batch_size=batch_size, shuffle=False, num_workers=0)
    ulcer_idx = next(
        (i for i, c in enumerate(full_ds.classes) if "abnormal" in c.lower() or "ulcer" in c.lower()),
        0,
    )

    tp = tn = fp = fn = 0
    with torch.inference_mode():
        for x, y in loader:
            logits = model(x.to(device))
            preds = torch.argmax(logits, dim=1).cpu().tolist()
            for p_i, y_i in zip(preds, y.tolist()):
                is_gt = y_i == ulcer_idx
                is_pred = p_i == ulcer_idx
                if is_gt and is_pred:
                    tp += 1
                elif not is_gt and not is_pred:
                    tn += 1
                elif not is_gt and is_pred:
                    fp += 1
                else:
                    fn += 1

    total = max(1, tp + tn + fp + fn)
    acc = (tp + tn) / total
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = 2.0 * precision * recall / max(1e-7, precision + recall)
    return {
        "split": split_name,
        "classes": full_ds.classes,
        "total": tp + tn + fp + fn,
        "accuracy": round(acc * 100.0, 2),
        "precision": round(precision * 100.0, 2),
        "recall": round(recall * 100.0, 2),
        "f1": round(f1 * 100.0, 2),
        "confusion": {"tp": tp, "tn": tn, "fp": fp, "fn": fn},
    }


def evaluate_task2(
    images_dir: Path,
    labels_dir: Path,
    model_choice: str = "attention",
    batch_size: int = 16,
    threshold: float = 0.5,
) -> Dict:
    from app.ml_engine.segmentation_inference import (
        ATTENTION_UNET_IMAGE_SIZE,
        UNETPP_IMAGE_SIZE,
        AttentionUNet,
    )

    if not images_dir.exists() or not labels_dir.exists():
        raise FileNotFoundError(f"Task 2 directories not found: {images_dir} / {labels_dir}")

    if model_choice == "sota":
        import segmentation_models_pytorch as smp

        weights_path = REPO_ROOT / "backend" / "models" / "heal6_tissue_sota_best.pth"
        model = smp.UnetPlusPlus(
            encoder_name="efficientnet-b4",
            encoder_weights=None,
            in_channels=3,
            classes=4,
        )
        model.load_state_dict(torch.load(weights_path, map_location="cpu", weights_only=True), strict=True)
        infer_size = UNETPP_IMAGE_SIZE
        is_multiclass = True
    else:
        weights_path = REPO_ROOT / "backend" / "app" / "ml_engine" / "weights" / "wound_segment_attention_unet.pth"
        model = AttentionUNet(in_channels=3, out_channels=1)
        model.load_state_dict(torch.load(weights_path, map_location="cpu", weights_only=True), strict=True)
        infer_size = ATTENTION_UNET_IMAGE_SIZE
        is_multiclass = False

    model.eval()
    tf = transforms.Compose([
        transforms.Resize((infer_size, infer_size)),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
    ])

    img_files = sorted(f for f in os.listdir(images_dir) if f.lower().endswith((".jpg", ".jpeg", ".png")))
    lbl_set = set(os.listdir(labels_dir))
    valid_files = [f for f in img_files if f in lbl_set]

    xs, gts = [], []
    for fname in valid_files:
        img = Image.open(images_dir / fname).convert("RGB")
        gt = Image.open(labels_dir / fname).convert("L").resize((infer_size, infer_size), Image.Resampling.NEAREST)
        xs.append(tf(img))
        gts.append(np.array(gt) > 127)

    ious, dices = [], []
    total_inter = total_union = total_pred = total_gt = 0.0
    with torch.inference_mode():
        for i in range(0, len(xs), batch_size):
            bx = torch.stack(xs[i : i + batch_size])
            out = model(bx)
            if is_multiclass:
                probs = torch.softmax(out, dim=1)
                raw_cls = torch.argmax(probs, dim=1)
                tconf = probs[:, 1] + probs[:, 2] + probs[:, 3]
                preds = ((raw_cls > 0) & (tconf >= threshold)).numpy()
            else:
                preds = (torch.sigmoid(out).squeeze(1) > threshold).numpy()

            for p_m, g_m in zip(preds, gts[i : i + batch_size]):
                inter = float(np.logical_and(p_m, g_m).sum())
                union = float(np.logical_or(p_m, g_m).sum())
                p_sum = float(p_m.sum())
                g_sum = float(g_m.sum())
                total_inter += inter
                total_union += union
                total_pred += p_sum
                total_gt += g_sum
                ious.append(1.0 if union == 0 else inter / union)
                dices.append(1.0 if (p_sum + g_sum) == 0 else (2.0 * inter) / (p_sum + g_sum))

    global_dice = (2.0 * total_inter) / max(1e-7, total_pred + total_gt)
    global_iou = total_inter / max(1e-7, total_union)
    return {
        "model": model_choice,
        "samples": len(ious),
        "mean_dice": round(float(np.mean(dices)) * 100.0, 2) if dices else 0.0,
        "mean_iou": round(float(np.mean(ious)) * 100.0, 2) if ious else 0.0,
        "global_dice": round(global_dice * 100.0, 2) if dices else 0.0,
        "global_iou": round(global_iou * 100.0, 2) if ious else 0.0,
    }


def evaluate_task2_sota(images_dir: Path, palette_dir: Path, batch_size: int = 16) -> Dict:
    from app.ml_engine.segmentation_inference import UNETPP_IMAGE_SIZE, load_segmentation_model

    if not images_dir.exists() or not palette_dir.exists():
        raise FileNotFoundError(f"DFUTissue directories not found: {images_dir} / {palette_dir}")

    model = load_segmentation_model()
    model.eval()
    device = next(model.parameters()).device

    tf = transforms.Compose([
        transforms.Resize((UNETPP_IMAGE_SIZE, UNETPP_IMAGE_SIZE)),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
    ])

    files = sorted(f for f in os.listdir(images_dir) if f.lower().endswith((".png", ".jpg", ".jpeg")))
    xs, gts = [], []
    for fname in files:
        pal_path = palette_dir / (os.path.splitext(fname)[0] + ".png")
        if not pal_path.is_file():
            continue
        img = Image.open(images_dir / fname).convert("RGB")
        pal = Image.open(pal_path).convert("RGB").resize(
            (UNETPP_IMAGE_SIZE, UNETPP_IMAGE_SIZE), Image.Resampling.NEAREST
        )
        pal_np = np.array(pal)
        gt = np.zeros((UNETPP_IMAGE_SIZE, UNETPP_IMAGE_SIZE), dtype=np.int64)
        for rgb, cid in DFUTISSUE_COLOR_MAP.items():
            gt[np.all(pal_np == rgb, axis=-1)] = cid
        xs.append(tf(img))
        gts.append(torch.from_numpy(gt))

    cm = torch.zeros((4, 4), dtype=torch.int64)
    bin_dices, bin_ious = [], []
    with torch.inference_mode():
        for i in range(0, len(xs), batch_size):
            bx = torch.stack(xs[i : i + batch_size]).to(device)
            preds = torch.argmax(model(bx), dim=1).cpu()
            for p_m, g_m in zip(preds, gts[i : i + batch_size]):
                k = (g_m.view(-1) >= 0) & (g_m.view(-1) < 4)
                cm += torch.bincount(4 * g_m.view(-1)[k] + p_m.view(-1)[k], minlength=16).reshape(4, 4)
                pb, gb = (p_m > 0), (g_m > 0)
                inter = float((pb & gb).sum())
                union = float((pb | gb).sum())
                denom = float(pb.sum() + gb.sum())
                bin_ious.append(1.0 if union == 0 else inter / union)
                bin_dices.append(1.0 if denom == 0 else (2.0 * inter) / denom)

    cm_f = cm.float()
    tp = torch.diag(cm_f)
    fp = cm_f.sum(dim=0) - tp
    fn = cm_f.sum(dim=1) - tp
    iou = (tp / (tp + fp + fn + 1e-7)) * 100.0
    dice = (2.0 * tp / (2.0 * tp + fp + fn + 1e-7)) * 100.0

    per_class = {
        DFUTISSUE_CLASS_NAMES[i]: {
            "dice": round(float(dice[i]), 2),
            "iou": round(float(iou[i]), 2),
            "gt_pixels": int(cm[i].sum()),
        }
        for i in range(4)
    }
    return {
        "samples": len(xs),
        "binary_mean_dice": round(float(np.mean(bin_dices)) * 100.0, 2) if bin_dices else 0.0,
        "binary_mean_iou": round(float(np.mean(bin_ious)) * 100.0, 2) if bin_ious else 0.0,
        "macro_dice_4class": round(float(dice.mean()), 2),
        "macro_iou_4class": round(float(iou.mean()), 2),
        "wound_tissue_macro_dice": round(float(dice[1:].mean()), 2),
        "wound_tissue_macro_iou": round(float(iou[1:].mean()), 2),
        "per_class": per_class,
    }


def main():
    parser = argparse.ArgumentParser(description="Evaluate Heal6 Task 1, Task 2A, and Task 2B models.")
    parser.add_argument("--task", choices=["task1", "task2", "task2_sota"], default="task1")
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--model", choices=["attention", "sota"], default="attention")
    parser.add_argument("--all", action="store_true", help="Evaluate full folder instead of unseen val split (Task 1 only).")
    args = parser.parse_args()

    if args.task == "task1":
        data_dir = args.data_dir or (REPO_ROOT / "ml_training" / "data" / "task1_wound_detect" / "Patches")
        metrics = evaluate_task1(data_dir, val_only=not args.all)
        print("Task 1 (ConvNeXt-Tiny) Evaluation:", metrics)
    elif args.task == "task2_sota":
        base = args.data_dir or (REPO_ROOT / "ml_training" / "data" / "task2_advancement" / "DFUTissue" / "Labeled" / "Padded")
        img_dir = base / "Images" / "Test" if (base / "Images" / "Test").exists() else base / "Images"
        pal_dir = base / "Palette" / "Test" if (base / "Palette" / "Test").exists() else base / "Palette"
        metrics = evaluate_task2_sota(img_dir, pal_dir)
        print("Task 2B (UNet++ EffNet-B4 / DFUTissue) Evaluation:", metrics)
    else:
        data_dir = args.data_dir or (REPO_ROOT / "ml_training" / "data" / "task2_area_segment" / "validation")
        metrics = evaluate_task2(data_dir / "images", data_dir / "labels", model_choice=args.model)
        print("Task 2 (Binary Wound Segmentation) Evaluation:", metrics)


if __name__ == "__main__":
    main()
