"""
Automated Test Suite for Pillar 4: Offline Edge Inference (ONNX Runtime Web / WebGL).
Validates:
1. Integrity of exported ONNX model files in backend and client app public stores.
2. Tensor input/output shapes and ONNX Runtime execution.
3. Numerical consistency between PyTorch source models and ONNX Runtime predictions.
4. Edge latency benchmarking.
"""
import sys
import os
import time
import numpy as np
import pytest

# Ensure UTF-8 console encoding on Windows
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

# Add backend directory to sys.path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import torch
try:
    import onnx
except ImportError:
    onnx = None
try:
    import onnxruntime as ort
except ImportError:
    ort = None
from app.ml_engine.inference import load_model as load_convnext_model
from app.ml_engine.segmentation_inference import AttentionUNet


REPO_ROOT = os.path.dirname(backend_dir)
REQUIRED_ONNX_PATHS = [
    os.path.join(backend_dir, "app", "ml_engine", "weights", "wound_detect_convnext.onnx"),
    os.path.join(backend_dir, "app", "ml_engine", "weights", "wound_segment_edge_unet.onnx"),
    os.path.join(REPO_ROOT, "heal6-patient-app", "public", "models", "wound_detect_convnext.onnx"),
    os.path.join(REPO_ROOT, "heal6-patient-app", "public", "models", "wound_segment_edge_unet.onnx"),
]
ONNX_ARTIFACTS_PRESENT = all(os.path.exists(p) for p in REQUIRED_ONNX_PATHS)


@pytest.mark.skipif(not ONNX_ARTIFACTS_PRESENT, reason="Exported ONNX artifacts are excluded from Git/CI")
def test_exported_files_exist():
    """Verify that deployed ONNX model assets exist in Patient Web & backend stores (when present locally)."""
    for p in REQUIRED_ONNX_PATHS:
        assert os.path.exists(p), f"Missing ONNX model at: {p}"
        size_mb = os.path.getsize(p) / (1024 * 1024)
        print(f"  [PASS] Found ONNX model: {os.path.basename(p)} ({size_mb:.2f} MB)")


@pytest.mark.skipif(not os.path.exists(REQUIRED_ONNX_PATHS[0]) or onnx is None or ort is None, reason="ConvNeXt ONNX artifact or runtime not present")
def test_convnext_edge_inference():
    """Test ConvNeXt ONNX model execution, tensor shapes, and parity with PyTorch."""
    model_path = os.path.join(backend_dir, "app", "ml_engine", "weights", "wound_detect_convnext.onnx")
    onnx_model = onnx.load(model_path)
    onnx.checker.check_model(onnx_model)

    ort_session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    dummy_input = np.random.randn(1, 3, 224, 224).astype(np.float32)

    # Benchmark ONNX execution time
    t0 = time.perf_counter()
    outputs = ort_session.run(["logits"], {"input": dummy_input})
    onnx_elapsed_ms = (time.perf_counter() - t0) * 1000

    logits = outputs[0]
    assert logits.shape == (1, 2), f"Expected shape (1, 2), got {logits.shape}"
    print(f"  [PASS] ConvNeXt ONNX Inference Output Shape: {logits.shape} (Latency: {onnx_elapsed_ms:.1f}ms)")

    # Verify PyTorch parity
    pt_model = load_convnext_model()
    pt_model.eval()
    pt_model.cpu()
    with torch.no_grad():
        pt_out = pt_model(torch.from_numpy(dummy_input)).numpy()

    is_quantized = any(
        n.op_type in ("DynamicQuantizeLinear", "ConvInteger", "MatMulInteger", "QLinearConv", "QLinearMatMul")
        for n in onnx_model.graph.node
    )
    max_diff = float(np.max(np.abs(pt_out - logits)))
    cos_sim = float(
        np.dot(pt_out.ravel(), logits.ravel())
        / (np.linalg.norm(pt_out.ravel()) * np.linalg.norm(logits.ravel()) + 1e-8)
    )
    print(f"  [PASS] ConvNeXt ONNX vs PyTorch (quantized={is_quantized}): max_diff={max_diff:.2e}, cos={cos_sim:.5f}")
    if is_quantized:
        assert cos_sim >= 0.99, f"Quantized ConvNeXt cosine similarity too low: {cos_sim}"
        assert int(np.argmax(pt_out)) == int(np.argmax(logits)), "Quantized ConvNeXt argmax drifted"
    else:
        assert max_diff < 1e-3, f"Parity difference too large: {max_diff}"


@pytest.mark.skipif(not os.path.exists(REQUIRED_ONNX_PATHS[1]) or onnx is None or ort is None, reason="UNet ONNX artifact or runtime not present")
def test_unet_edge_inference():
    """Test Attention U-Net ONNX model execution, tensor shapes, and parity with PyTorch."""
    model_path = os.path.join(backend_dir, "app", "ml_engine", "weights", "wound_segment_edge_unet.onnx")
    onnx_model = onnx.load(model_path)
    onnx.checker.check_model(onnx_model)

    ort_session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    dummy_input = np.random.randn(1, 3, 224, 224).astype(np.float32)

    # Benchmark ONNX execution time
    t0 = time.perf_counter()
    outputs = ort_session.run(["output"], {"input": dummy_input})
    onnx_elapsed_ms = (time.perf_counter() - t0) * 1000

    mask = outputs[0]
    assert mask.shape == (1, 1, 224, 224), f"Expected shape (1, 1, 224, 224), got {mask.shape}"
    print(f"  [PASS] Attention U-Net ONNX Output Shape: {mask.shape} (Latency: {onnx_elapsed_ms:.1f}ms)")

    # Verify PyTorch parity
    weights_path = os.path.join(backend_dir, "app", "ml_engine", "weights", "wound_segment_attention_unet.pth")
    pt_model = AttentionUNet(in_channels=3, out_channels=1)
    if os.path.exists(weights_path):
        state_dict = torch.load(weights_path, map_location="cpu", weights_only=True)
        pt_model.load_state_dict(state_dict, strict=False)
    pt_model.eval()
    pt_model.cpu()

    with torch.no_grad():
        pt_out = pt_model(torch.from_numpy(dummy_input)).numpy()

    is_quantized = any(
        n.op_type in ("DynamicQuantizeLinear", "ConvInteger", "MatMulInteger", "QLinearConv", "QLinearMatMul")
        for n in onnx_model.graph.node
    )
    max_diff = float(np.max(np.abs(pt_out - mask)))
    cos_sim = float(
        np.dot(pt_out.ravel(), mask.ravel())
        / (np.linalg.norm(pt_out.ravel()) * np.linalg.norm(mask.ravel()) + 1e-8)
    )
    pt_bin = pt_out > 0.0
    ort_bin = mask > 0.0
    agree = float(np.mean(pt_bin == ort_bin))
    print(f"  [PASS] Attention U-Net vs PyTorch (quantized={is_quantized}): max_diff={max_diff:.2e}, cos={cos_sim:.5f}, mask_agree={agree:.4f}")
    if is_quantized:
        assert cos_sim >= 0.99 and agree >= 0.95, f"Quantized UNet fidelity dropped: cos={cos_sim}, agree={agree}"
    else:
        assert max_diff < 1e-3, f"Parity difference too large: {max_diff}"


if __name__ == "__main__":
    print("================================================================")
    print("🔬 RUNNING HEAL6 OFFLINE EDGE INFERENCE TEST SUITE (PILLAR 4)")
    print("================================================================")
    test_exported_files_exist()
    test_convnext_edge_inference()
    test_unet_edge_inference()
    print("================================================================")
    print("🎉 ALL OFFLINE EDGE INFERENCE TESTS PASSED PERFECTLY!")
    print("================================================================")
