"""Extract the native yaku-pack table from the installed Unity resources."""
import argparse, hashlib, json
from pathlib import Path

def extract(path):
    raw=path.read_bytes()
    marker=raw.find(b'YakuPacks')
    if marker < 0: raise ValueError('YakuPacks resource not found')
    first=raw.find(b'"name" : "wind"')
    if first < 0: raise ValueError('Unexpected YakuPacks layout')
    start=raw.rfind(b'[',0,first)
    if start < 0: raise ValueError('YakuPacks array not found')
    table,_=json.JSONDecoder().raw_decode(raw[start:start+200000].decode('utf-8',errors='replace'))
    fields=('common','rare','epic','legendary','ancient')
    if len(table)<10 or any(not isinstance(p.get('id'),int) or not isinstance(p.get('name'),str)
       or len(p.get('weights',[]))!=5 or any(not isinstance(p.get(k),list) for k in fields) for p in table):
        raise ValueError('Unexpected YakuPacks schema')
    return {'schema':1,'resourcesSha256':hashlib.sha256(raw).hexdigest(),'packs':table}

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--resources',type=Path,required=True)
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    result=extract(args.resources)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Extracted',len(result['packs']),'yaku packs')