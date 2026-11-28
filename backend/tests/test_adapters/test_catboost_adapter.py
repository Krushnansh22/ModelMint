"""Regression tests for the CatBoost adapter (no catboost install required)."""
from __future__ import annotations

import sys
import types

from app.models.adapters.catboost_adapter import CatBoostAdapter


def test_load_model_uses_the_instance_api(monkeypatch):
    """catboost.CatBoost.load_model is an instance method.

    Calling it on the class (`CatBoost.load_model(path)`) passes the path as
    `self` and fails with "Exactly one of fname/stream/blob arguments mustn't
    be None" on real catboost builds. Load via a CatBoost() instance instead.
    """
    calls: dict[str, object] = {}

    class FakeModel:
        feature_names_ = ["a", "b", "c", "d"]

        def predict(self, features):  # noqa: ANN001
            return [[0.0, 1.0]]

    class FakeCatBoost:
        def load_model(self, fname=None, format="cbm", stream=None, blob=None):
            calls["fname"] = fname
            calls["format"] = format
            return FakeModel()

    fake_module = types.ModuleType("catboost")
    fake_module.CatBoost = FakeCatBoost
    fake_module.__version__ = "test"
    monkeypatch.setitem(sys.modules, "catboost", fake_module)

    adapter = CatBoostAdapter()
    adapter.load("model.cbm")

    assert calls["fname"] == "model.cbm"
    assert adapter._model is not None
    assert adapter._n_features == 4
