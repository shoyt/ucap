"""Synthetic parser and byte-pin controls; not a new publisher-source review."""
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import runpy
import sys
import tempfile
import warnings
from zipfile import ZIP_DEFLATED, ZipFile, BadZipFile
from xml.etree.ElementTree import ParseError

root = Path(__file__).resolve().parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location(name, root / "scripts" / (name + ".py"))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def refused(call, expected=None, exceptions=(SystemExit,)):
    try:
        call()
    except exceptions as error:
        if expected is not None:
            assert expected in str(error)
        return
    raise AssertionError("Synthetic negative source control accepted")


def invoke_cli(name, args):
    previous = sys.argv
    try:
        sys.argv = [name, *args]
        runpy.run_path(str(root / "scripts" / (name + ".py")), run_name="__main__")
    finally:
        sys.argv = previous


ai = module("verify-ai-sources")
ssdf = module("verify-ssdf")
with tempfile.TemporaryDirectory() as temp:
    folder = Path(temp)
    fixtures = {
        "owasp": b"<h1>LLM06:2025 Excessive Agency</h1><p>minimum necessary</p>",
        "mcp": b"<p>MUST validate the Origin</p><p>SHOULD bind only to localhost</p>2025-11-25/basic/transports",
        "ac6": json.dumps({"catalog": {"metadata": {"version": "5.2.0"}, "groups": [
            {"controls": [{"id": "ac-6", "title": "Least Privilege"}]}]}}).encode(),
        "roles": json.dumps({"documents": [{"version": "2.2.0"}], "elements": [
            {"element_identifier": "DD-WRL-005", "element_type": "work_role",
             "title": "Software Security Assessment"}]}).encode(),
    }
    identifiers = {"owasp": "owasp.llm", "ac6": "nist.sp.800-53", "mcp": "mcp", "roles": "nist.nice"}

    def write_sources(values):
        for name, data in values.items():
            (folder / name).write_bytes(data)
        return ai.FRAMEWORKS + "\n" + ",\n".join(
            "('%s','%s')" % (identifiers[name], sha256(data).hexdigest())
            for name, data in values.items()) + ";"

    pins = write_sources(fixtures)
    result = ai._verify_materials(folder, pins)
    assert result == {identifiers[name]: {"file": name, "sha256": sha256(data).hexdigest()}
                      for name, data in fixtures.items()}
    refused(lambda: ai.verify(folder), "Review required for owasp")
    refused(lambda: invoke_cli("verify-ai-sources", []), "Usage:")
    refused(lambda: invoke_cli("verify-ai-sources", [str(folder)]), "Review required for owasp")
    refused(lambda: ai._verify_materials(folder, ""), "framework pins")
    refused(lambda: ai._verify_materials(folder, pins.replace("('owasp.llm',", "('other',")),
            "owasp")
    refused(lambda: ai._verify_materials(folder, pins.replace(";", ",('owasp.llm','duplicate');")),
            "owasp")
    for name in fixtures:
        changed = dict(fixtures)
        if name in ("owasp", "mcp"):
            changed[name] = b"<p>synthetic wrong semantic anchor</p>"
        else:
            data = json.loads(fixtures[name])
            if name == "ac6":
                data["catalog"]["groups"][0]["controls"][0]["title"] = "Wrong"
            else:
                data["elements"][0]["title"] = "Wrong"
            changed[name] = json.dumps(data).encode()
        wrong_pins = write_sources(changed)
        refused(lambda: ai._verify_materials(folder, wrong_pins), name)
        refused(lambda: ai._verify_materials(folder, pins), name)
        write_sources(fixtures)
    fixture = folder / "owasp"
    fixture.unlink()
    refused(lambda: ai._verify_materials(folder, pins), "owasp")
    fixture.symlink_to(folder / "mcp")
    refused(lambda: ai._verify_materials(folder, pins), "owasp")
    fixture.unlink()
    with fixture.open("wb") as stream:
        stream.seek(ai.MAX_SOURCE_BYTES)
        stream.write(b"x")
    refused(lambda: ai._verify_materials(folder, pins), "owasp")
    write_sources(fixtures)

    workbook = folder / "synthetic.xlsx"
    name = "xl/sharedStrings.xml"

    def archive(values):
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Duplicate name:.*", category=UserWarning)
            with ZipFile(workbook, "w", compression=ZIP_DEFLATED) as z:
                for member, data in values:
                    z.writestr(member, data)
        digest = sha256(workbook.read_bytes()).hexdigest()
        migration = f"'{digest}' '{ssdf.URL}' 'PW.4.4' 'PW.9.2'"
        return digest, migration

    xml = b"<sst><si><t>PW.4.4: fixture</t></si><si><t>PW.9.2: fixture</t></si></sst>"
    digest, migration = archive([(name, xml)])
    assert ssdf._verify_workbook(workbook, migration, digest) == ssdf.TASKS
    refused(lambda: ssdf.verify(workbook), "Unexpected source digest")
    refused(lambda: invoke_cli("verify-ssdf", []), "Usage:")
    refused(lambda: invoke_cli("verify-ssdf", [str(workbook)]), "Unexpected source digest")
    refused(lambda: ssdf._verify_workbook(workbook, "", digest), "curated migration")
    refused(lambda: ssdf._verify_workbook(workbook, migration.replace("'PW.9.2'", ""), digest),
            "ambiguous task")
    wrong_digest = "0" * 64
    refused(lambda: ssdf._verify_workbook(workbook, migration.replace(digest, wrong_digest), wrong_digest),
            "Unexpected source digest")
    for entries, label in (
        ([("other", xml)], "bounded shared-string"),
        ([(name, xml), (name, xml)], "bounded shared-string"),
        ([(name, b"x" * (ssdf.MAX_XML_BYTES + 1))], "bounded shared-string"),
        ([(name, b"<sst><si>PW.4.4: fixture</si></sst>")], "ambiguous task"),
        ([(name, b"<sst><si>PW.4.4: fixture</si><si>PW.4.4: repeated</si><si>PW.9.2: fixture</si></sst>")],
         "ambiguous task"),
    ):
        digest, migration = archive(entries)
        refused(lambda: ssdf._verify_workbook(workbook, migration, digest), label)
    digest, migration = archive([(name, b"<invalid>")])
    refused(lambda: ssdf._verify_workbook(workbook, migration, digest), exceptions=(ParseError,))
    workbook.write_bytes(b"invalid archive")
    digest = sha256(workbook.read_bytes()).hexdigest()
    migration = f"'{digest}' '{ssdf.URL}' 'PW.4.4' 'PW.9.2'"
    refused(lambda: ssdf._verify_workbook(workbook, migration, digest), exceptions=(BadZipFile,))
    workbook.unlink()
    refused(lambda: ssdf._verify_workbook(workbook, migration, digest), "bounded regular")
    workbook.symlink_to(folder / "mcp")
    refused(lambda: ssdf._verify_workbook(workbook, migration, digest), "bounded regular")
    workbook.unlink()
    with workbook.open("wb") as stream:
        stream.seek(ssdf.MAX_WORKBOOK_BYTES)
        stream.write(b"x")
    refused(lambda: ssdf._verify_workbook(workbook, migration, digest), "bounded regular")
print("PASS synthetic publisher byte pins, semantic anchors, ambiguous and oversized archives, and actual pin refusal")
