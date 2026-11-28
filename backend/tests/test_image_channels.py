"""Image preparation must preserve the model's declared channel count."""
import base64
import io

import pytest
import numpy as np
from PIL import Image


@pytest.mark.parametrize('adapter', ['keras_adapter', 'tflite_adapter'])
@pytest.mark.parametrize('channels', [1, 3, 4])
@pytest.mark.parametrize('channels_first', [False, True])
def test_declared_image_channels(adapter, channels, channels_first):
    from importlib import import_module
    module = import_module(f'app.models.adapters.{adapter}')
    buffer = io.BytesIO()
    Image.new('RGB', (16, 12), (30, 60, 90)).save(buffer, format='PNG')
    encoded = base64.b64encode(buffer.getvalue()).decode()
    dims = (channels, 8, 10) if channels_first else (8, 10, channels)
    shape = (1, *dims) if adapter == 'tflite_adapter' else dims
    result = module._decode_image(encoded, shape, channels_first)
    assert result.shape == (1, *dims)
    assert result.dtype == np.float32
    assert np.isfinite(result).all()
