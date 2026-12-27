"""Read the installed game's collection resources without modifying game files.

Requires UnityPy and TypeTreeGeneratorAPI. See --help. The Yaku prefix is
read explicitly because this game's serialized YakuType tree is not reliably
decoded by the generator. The parser checks lengths and validates identifiers.
"""
import argparse, hashlib, json, math, struct
from pathlib import Path
import UnityPy
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator

def normalize(s):
    return "".join(c for c in str(s).lower() if c.isalnum())

def yaku_prefix(obj):
    b = obj.get_raw_data()
    p = 28
    def integer():
        nonlocal p
        if p + 4 > len(b): raise ValueError("truncated integer")
        v = struct.unpack_from("<i", b, p)[0]
        p += 4
        return v
    def string():
        nonlocal p
        n = integer()
        if n < 0 or n > 10000 or p + n > len(b): raise ValueError("invalid string")
        v = b[p:p+n].decode("utf-8")
        p = (p+n+3) & ~3
        return v
    name = string()
    typ, custom, fixed, rarity, fan = integer(), string(), integer(), integer(), integer()
    growth, leveling = struct.unpack_from("<dd", b, p)
    p += 16
    if not name.startswith("yaku_") or not 0 <= fixed < 10000 or not 0 <= fan < 10000:
        raise ValueError("unexpected Yaku layout: " + name)
    if not all(math.isfinite(v) for v in (growth, leveling)):
        raise ValueError("invalid Yaku factors")
    n = integer()
    if not 0 <= n < 300: raise ValueError("invalid legacy yaku count")
    legacy = [integer() for _ in range(n)]
    n = integer()
    if not 0 <= n < 300: raise ValueError("invalid included yaku count")
    included = [{"fixed": integer(), "custom": string()} for _ in range(n)]
    return dict(asset=name, type=typ, custom=custom, fixed=fixed, rarity=rarity,
                fullFan=fan, growthFactor=growth, levelingFactor=leveling,
                legacyIncluded=legacy, included=included)

def localization(aa):
    shared = {}
    for o in UnityPy.load(str(next(aa.glob("*assets-shared_assets_all.bundle")))).objects:
        if o.type.name != "MonoBehaviour": continue
        t = o.read_typetree()
        if "m_Entries" in t:
            shared[t["m_Name"].replace(" Shared Data", "")] = {
                x["m_Id"]: x["m_Key"] for x in t["m_Entries"]}
    tables = {}
    for o in UnityPy.load(str(next(aa.glob("*string-tables-chinese(simplified)*")))).objects:
        if o.type.name != "MonoBehaviour": continue
        t = o.read_typetree()
        name = t["m_Name"].replace("_zh-Hans", "")
        keys = shared.get(name, {})
        tables[name] = {keys[x["m_Id"]]: x["m_Localized"] for x in t["m_TableData"]
                        if x["m_Id"] in keys}
    return tables

def extract(game):
    data = game / "Aotenjo_Data"
    aa = data / "StreamingAssets" / "aa" / "StandaloneWindows64"
    tables = localization(aa)
    game_text, yaku_text = tables["GameTable"], tables["YakuInfo"]
    ytext = {normalize(k[:-5]): (v, yaku_text.get(k[:-5] + "_description", ""))
             for k, v in yaku_text.items() if k.endswith("_name")}
    env = UnityPy.load(str(data / "resources.assets"))
    gen = TypeTreeGenerator(env.objects[0].assets_file.unity_version)
    gen.load_local_dll_folder(str(data / "Managed"))
    env.typetree_generator = gen
    yakus, artifacts, errors = [], [], []
    for o in env.objects:
        if o.type.name != "MonoBehaviour": continue
        try:
            head = o.parse_monobehaviour_head()
            cls = head.m_Script.read().m_ClassName
            if cls == "Yaku":
                row = yaku_prefix(o)
                name, description = ytext.get(normalize(row["asset"]), ("", ""))
                row.update(name=name, description=description)
                yakus.append(row)
            elif cls == "ArtifactDefinitionData":
                try:
                    t = o.read_typetree()
                except Exception:
                    # Some definitions have arrays the generator cannot decode.
                    # The leading name, registration key and rarity remain stable.
                    b = o.get_raw_data()
                    pos = 28
                    def read_string():
                        nonlocal pos
                        n = struct.unpack_from("<i", b, pos)[0]; pos += 4
                        if not 0 <= n <= 10000 or pos+n > len(b):
                            raise ValueError("invalid artifact string")
                        value = b[pos:pos+n].decode("utf-8"); pos = (pos+n+3)&~3
                        return value
                    read_string()
                    key = read_string()
                    rarity = struct.unpack_from("<i", b, pos)[0]
                    if not key or not 0 <= rarity < 100:
                        raise ValueError("invalid artifact prefix")
                    t = {"regName":key, "baseRarity":rarity}
                key = str(t["regName"])
                row = {"key": key, "rarity": t["baseRarity"], "metadataComplete": "tags" in t}
                for field in ("deckIn", "deckBlocked", "setIn", "setBlocked", "materialRequired", "tags"):
                    row[field] = t.get(field)
                row["name"] = game_text.get("artifact_" + key + "_name", "")
                row["description"] = game_text.get("artifact_" + key + "_description", "")
                artifacts.append(row)
        except Exception as exc:
            errors.append(str(exc)[:160])
    gadgets = [{"key": k[len("gadget_"):-len("_name")], "name": v,
                "description": game_text.get(k[:-5] + "_description", "")}
               for k, v in game_text.items() if k.startswith("gadget_") and k.endswith("_name")]
    if len(yakus) < 100 or len(artifacts) < 200 or not gadgets:
        raise RuntimeError(f"Unexpected resource counts {len(yakus)}, {len(artifacts)}, {len(gadgets)}")
    digest = hashlib.sha256((data / "resources.assets").read_bytes()).hexdigest()
    return {"schema": 1, "source": "local Aotenjo resources.assets and zh-Hans tables",
            "resourcesSha256": digest, "yakus": sorted(yakus, key=lambda x:x["fixed"]),
            "artifacts": sorted(artifacts, key=lambda x:x["key"]),
            "gadgets": sorted(gadgets, key=lambda x:x["key"]), "parseWarnings": errors}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--game-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = extract(args.game_root)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Collection:", len(result["yakus"]), "yakus,", len(result["artifacts"]),
          "artifacts,", len(result["gadgets"]), "gadgets,", len(result["parseWarnings"]), "warnings")

if __name__ == "__main__":
    main()
