"""SBOM generation (`.github/scripts/generate_sbom.py`): the CycloneDX document lists the
runtime dependencies from the hashed locks with their versions and hashes, never dev tools."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

from app import __version__
from tests.base import HermeticTestCase

REPO = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("generate_sbom", REPO / ".github" / "scripts" / "generate_sbom.py")
sbom_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sbom_mod)


class SbomTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.sbom = sbom_mod.build_sbom(REPO / "reader")
        self.by_purl = {c["purl"].split("@")[0]: c for c in self.sbom["components"]}

    def test_document_identifies_the_app_and_spec(self):
        self.assertEqual(self.sbom["bomFormat"], "CycloneDX")
        self.assertEqual(self.sbom["specVersion"], "1.5")
        self.assertRegex(self.sbom["serialNumber"], r"^urn:uuid:[0-9a-f-]{36}$")
        app = self.sbom["metadata"]["component"]
        self.assertEqual((app["name"], app["version"]), ("FRAMEWORK", __version__))
        self.assertEqual(app["licenses"], [{"license": {"id": "AGPL-3.0-only"}}])
        self.assertEqual(self.sbom["components"], sorted(self.sbom["components"], key=lambda c: (c["purl"], c["bom-ref"])))

    def test_runtime_python_and_frontend_dependencies_are_present_with_versions(self):
        lock_pins = {}
        for raw in (REPO / "reader" / "requirements.txt").read_text(encoding="utf-8").splitlines():
            if raw.startswith("#") or raw[:1].isspace() or "==" not in raw:
                continue
            head = raw.split(";")[0].rstrip("\\").strip()
            name, version = head.split("==", 1)
            lock_pins[name.lower().replace("_", "-")] = version
        self.assertEqual(self.by_purl["pkg:pypi/fastapi"]["version"], lock_pins["fastapi"])
        self.assertEqual(self.by_purl["pkg:pypi/httpx"]["version"], lock_pins["httpx"])
        npm_pkgs = json.loads((REPO / "reader" / "frontend" / "package-lock.json").read_text(encoding="utf-8"))["packages"]
        self.assertEqual(self.by_purl["pkg:npm/marked"]["version"], npm_pkgs["node_modules/marked"]["version"])
        self.assertEqual(self.by_purl["pkg:npm/dompurify"]["version"], npm_pkgs["node_modules/dompurify"]["version"])
        self.assertIn("(MPL-2.0 OR Apache-2.0)", json.dumps(self.by_purl["pkg:npm/dompurify"]))

    def test_npm_runtime_components_include_transitive_deps_and_integrity_hashes(self):
        npm = [c for c in self.sbom["components"] if c["purl"].startswith("pkg:npm/")]
        names = {c["name"] for c in npm}
        self.assertTrue({"dompurify", "marked", "@types/trusted-types"} <= names)
        for component in npm:
            hashes = component.get("hashes") or []
            self.assertTrue(hashes, component["name"])
            self.assertEqual(hashes[0]["alg"], "SHA-512")
            self.assertRegex(hashes[0]["content"], r"^[0-9a-f]{128}$")

    def test_python_lock_parsing_handles_extras_and_rejects_unparsed_lines(self):
        with tempfile.TemporaryDirectory() as td:
            lock = Path(td) / "requirements.txt"
            lock.write_text("packaging[extra]==25.0 ; python_version >= '3.10' \\\n"
                            "    --hash=sha256:" + "a" * 64 + "\n", encoding="utf-8")
            comps = sbom_mod.python_components(lock)
            self.assertEqual((comps[0]["name"], comps[0]["version"]), ("packaging", "25.0"))
            lock.write_text("not a pin\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                sbom_mod.python_components(lock)

    def test_every_python_component_carries_sha256_hashes_and_no_dev_tools_leak_in(self):
        py = [c for c in self.sbom["components"] if c["purl"].startswith("pkg:pypi/")]
        self.assertTrue(py)
        for component in py:
            self.assertTrue(component["hashes"], component["name"])
            for h in component["hashes"]:
                self.assertEqual(h["alg"], "SHA-256")
                self.assertRegex(h["content"], r"^[0-9a-f]{64}$")
        names = {c["name"].lower() for c in self.sbom["components"]}
        self.assertFalse({"ruff", "mypy", "pytest", "playwright", "vite", "typescript"} & names)

    def test_cli_writes_the_document(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "sbom.cdx.json"
            self.assertEqual(sbom_mod.main(["--reader", str(REPO / "reader"), "--output", str(out)]), 0)
            doc = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(doc["bomFormat"], "CycloneDX")
        self.assertEqual(len(doc["components"]), len(self.sbom["components"]))


if __name__ == "__main__":
    unittest.main()
