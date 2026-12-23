"""
Heal6 Neural Model Export & INT8 Quantization Pipeline for WebGL / Wasm Edge Inference.
Converts & Quantizes:
1. ConvNeXt-Tiny Ulcer & Infection Classifier -> wound_detect_convnext.onnx (INT8)
2. Attention U-Net Edge Wound Segmenter -> wound_segment_edge_unet.onnx (INT8)
"""
import os
import sys
import copy
import shutil

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

import torch
import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType
from onnxruntime.quantization.shape_inference import quant_pre_process

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.ml_engine.inference import load_model as load_convnext_model
from app.ml_engine.segmentation_inference import AttentionUNet


def _quantize_onnx_int8(fp32_path: str, input_shape: tuple = (1, 3, 224, 224)) -> None:
    """Applies shape preprocessing + dynamic UINT8 weight quantization and verifies ORT execution."""
    pre_path = fp32_path + ".pre.tmp"
    quant_temp_path = fp32_path + ".int8.tmp"
    try:
        fp32_mb = os.path.getsize(fp32_path) / (1024 * 1024)
        quant_pre_process(fp32_path, pre_path)
        quantize_dynamic(
            model_input=pre_path,
            model_output=quant_temp_path,
            weight_type=QuantType.QUInt8
        )
        # Verify the quantized ONNX model actually executes in ONNX Runtime before replacing FP32
        sess = ort.InferenceSession(quant_temp_path, providers=["CPUExecutionProvider"])
        in_name = sess.get_inputs()[0].name
        sess.run(None, {in_name: np.zeros(input_shape, dtype=np.float32)})
        shutil.move(quant_temp_path, fp32_path)
        int8_mb = os.path.getsize(fp32_path) / (1024 * 1024)
        reduction = (1.0 - (int8_mb / max(fp32_mb, 1e-5))) * 100.0
        print(f"⚡ [INT8 QUANTIZATION] {os.path.basename(fp32_path)}: {fp32_mb:.2f} MB -> {int8_mb:.2f} MB (-{reduction:.1f}%)")
    except Exception as q_err:
        print(f"⚠️ [QUANTIZATION NOTE] Keeping FP32 model ({q_err})")
    finally:
        for tmp_p in (pre_path, quant_temp_path):
            if os.path.exists(tmp_p):
                os.remove(tmp_p)


def export_convnext_to_onnx(output_path: str):
    print("📦 [1/4] Loading PyTorch ConvNeXt model...")
    model = copy.deepcopy(load_convnext_model())
    model.eval()
    model.cpu()

    dummy_input = torch.randn(1, 3, 224, 224, dtype=torch.float32)

    print(f"🔄 [2/4] Exporting ConvNeXt to ONNX: {output_path}...")
    torch.onnx.export(
        model,
        dummy_input,
        output_path,
        export_params=True,
        opset_version=14,
        do_constant_folding=True,
        input_names=["input"],
        output_names=["logits"],
        dynamic_axes={"input": {0: "batch_size"}, "logits": {0: "batch_size"}},
        dynamo=False
    )

    onnx_model = onnx.load(output_path)
    onnx.checker.check_model(onnx_model)

    with torch.no_grad():
        pt_out = model(dummy_input).numpy()

    ort_session = ort.InferenceSession(output_path, providers=["CPUExecutionProvider"])
    ort_out = ort_session.run(["logits"], {"input": dummy_input.numpy()})[0]
    max_diff = np.max(np.abs(pt_out - ort_out))
    print(f"📊 ConvNeXt FP32 Max Diff: {max_diff:.2e}")

    _quantize_onnx_int8(output_path)


def export_unet_to_onnx(output_path: str):
    print("📦 [3/4] Loading PyTorch Attention U-Net model...")
    script_dir = os.path.dirname(os.path.abspath(__file__))
    weights_path = os.path.join(script_dir, "weights", "wound_segment_attention_unet.pth")

    model = AttentionUNet(in_channels=3, out_channels=1)
    if os.path.exists(weights_path):
        state_dict = torch.load(weights_path, map_location="cpu", weights_only=True)
        model.load_state_dict(state_dict, strict=False)

    model.eval()
    model.cpu()

    dummy_input = torch.randn(1, 3, 224, 224, dtype=torch.float32)

    print(f"🔄 [4/4] Exporting Attention U-Net to ONNX: {output_path}...")
    torch.onnx.export(
        model,
        dummy_input,
        output_path,
        export_params=True,
        opset_version=14,
        do_constant_folding=True,
        input_names=["input"],
        output_names=["output"],
        dynamic_axes={"input": {0: "batch_size"}, "output": {0: "batch_size"}},
        dynamo=False
    )

    onnx_model = onnx.load(output_path)
    onnx.checker.check_model(onnx_model)

    _quantize_onnx_int8(output_path)


def deploy_to_client_apps(exported_files: list):
    repo_root = os.path.dirname(backend_dir)
    target_dirs = [
        os.path.join(repo_root, "heal6-patient-app", "public", "models"),
    ]
    for target_dir in target_dirs:
        os.makedirs(target_dir, exist_ok=True)
        for src in exported_files:
            dest = os.path.join(target_dir, os.path.basename(src))
            shutil.copyfile(src, dest)
            size_mb = os.path.getsize(dest) / (1024 * 1024)
            print(f"🚀 Deployed {os.path.basename(src)} ({size_mb:.2f} MB) -> {dest}")


if __name__ == "__main__":
    script_dir = os.path.dirname(os.path.abspath(__file__))
    weights_dir = os.path.join(script_dir, "weights")
    os.makedirs(weights_dir, exist_ok=True)

    convnext_onnx = os.path.join(weights_dir, "wound_detect_convnext.onnx")
    unet_onnx = os.path.join(weights_dir, "wound_segment_edge_unet.onnx")

    export_convnext_to_onnx(convnext_onnx)
    export_unet_to_onnx(unet_onnx)
    deploy_to_client_apps([convnext_onnx, unet_onnx])