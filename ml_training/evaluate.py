"""
Heal6 Offline Clinical Model Evaluation Harness
================================================
Evaluates trained Task 1 (ConvNeXt-Tiny Ulcer Classifier) and Task 2 (UNet++ / Attention U-Net)
checkpoints against local validation cohorts and prints precision/recall/F1/Dice/IoU metrics.
"""

import argparse
import os
import sys
from pathlib import Path
from PIL import Image
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def evaluate_task1(dataset_dir: Path) -> dict:
    from app.ml_engine.inference import predict_wound

    if not dataset_dir.exists():
        raise FileNotFoundError(f"Task 1 dataset directory not found: {dataset_dir}")

    tp = tn = fp = fn = 0
    for label_dir in sorted(dataset_dir.iterdir()):
        if not label_dir.is_dir():
            continue
        is_ulcer_gt = "abnormal" in label_dir.name.lower() or "ulcer" in label_dir.name.lower()
        for img_file in sorted(label_dir.iterdir()):
            if img_file.suffix.lower() not in (".jpg", ".jpeg", ".png"):
                continue
            img = Image.open(img_file).convert("RGB")
            pred = predict_wound(img)
            pred_ulcer = bool(pred.get("is_ulcer", False))
            if is_ulcer_gt and pred_ulcer:
                tp += 1
            elif not is_ulcer_gt and not pred_ulcer:
                tn += 1
            elif not is_ulcer_gt and pred_ulcer:
                fp += 1
            else:
                fn += 1

    total = max(1, tp + tn + fp + fn)
    acc = (tp + tn) / total
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = 2 * precision * recall / max(1e-7, precision + recall)
    return {
        "total": tp + tn + fp + fn,
        "accuracy": round(acc * 100, 2),
        "precision": round(precision * 100, 2),
        "recall": round(recall * 100, 2),
        "f1": round(f1 * 100, 2),
        "confusion": {"tp": tp, "tn": tn, "fp": fp, "fn": fn},
    }


def evaluate_task2(images_dir: Path, labels_dir: Path) -> dict:
    from app.ml_engine.segmentation_inference import predict_wound_mask

    if not images_dir.exists() or not labels_dir.exists():
        raise FileNotFoundError(f"Task 2 directories not found: {images_dir} / {labels_dir}")

    img_files = sorted(f for f in os.listdir(images_dir) if f.lower().endswith((".jpg", ".jpeg", ".png")))
    lbl_set = set(os.listdir(labels_dir))
    ious = []
    dices = []

    for fname in img_files:
        if fname not in lbl_set:
            continue
        img = Image.open(images_dir / fname).convert("RGB")
        gt_mask = np.array(Image.open(labels_dir / fname).convert("L")) > 127
        res = predict_wound_mask(img)
        pred_mask = np.asarray(res["raw_mask_np"]) > 0
        if pred_mask.shape != gt_mask.shape:
            pred_mask = np.array(
                Image.fromarray(pred_mask.astype(np.uint8) * 255).resize(
                    (gt_mask.shape[1], gt_mask.shape[0]), Image.Resampling.NEAREST
                )
            ) > 0
        inter = float(np.logical_and(pred_mask, gt_mask).sum())
        union = float(np.logical_or(pred_mask, gt_mask).sum())
        denom_dice = float(pred_mask.sum() + gt_mask.sum())
        ious.append(1.0 if union == 0 else inter / union)
        dices.append(1.0 if denom_dice == 0 else (2.0 * inter) / denom_dice)

    return {
        "samples": len(ious),
        "mean_iou": round(float(np.mean(ious)) * 100, 2) if ious else 0.0,
        "mean_dice": round(float(np.mean(dices)) * 100, 2) if dices else 0.0,
    }


def main():
    parser = argparse.ArgumentParser(description="Evaluate Heal6 Task 1 & Task 2 models.")
    parser.add_argument("--task", choices=["task1", "task2"], default="task1")
    parser.add_argument("--data-dir", type=Path, default=REPO_ROOT / "ml_training" / "data" / "task1_wound_detect" / "Patches")
    args = parser.parse_args()

    if args.task == "task1":
        metrics = evaluate_task1(args.data_dir)
        print("Task 1 (ConvNeXt) Evaluation:", metrics)
    else:
        metrics = evaluate_task2(args.data_dir / "images", args.data_dir / "labels")
        print("Task 2 (Segmentation) Evaluation:", metrics)


if __name__ == "__main__":
    main()
