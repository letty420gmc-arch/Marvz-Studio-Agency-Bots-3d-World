# Downloads the CC0 originals from Poly Haven (and the MIT water ripples from three.js) into raw/.
import json,urllib.request,os,concurrent.futures as f
models="metal_office_desk modern_arm_chair_01 potted_plant_04 painted_wooden_bench CoffeeCart_01 street_lamp_02 outdoor_table_chair_set_01 classic_laptop namaqualand_boulder_02".split()
tex="leafy_grass concrete_pavers wood_floor_deck coast_sand_01".split()
def get(u,b=False):
    r=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'asset-fetch'}),timeout=60).read()
    return r
def save(u,p):
    os.makedirs(os.path.dirname(p),exist_ok=True); open(p,'wb').write(get(u))
jobs=[]
for m in models:
    k=json.loads(get('https://api.polyhaven.com/files/'+m))['gltf']['1k']['gltf']
    jobs.append((k['url'],f'raw/{m}/{m}.gltf'))
    for n,v in k['include'].items(): jobs.append((v['url'],f'raw/{m}/{n}'))
for t in tex:
    try: d=json.loads(get('https://api.polyhaven.com/files/'+t))
    except Exception as e: print(t,e); continue
    for a,b in (('Diffuse','diff'),('nor_gl','nor'),('arm','arm')):
        if a in d: jobs.append((d[a]['1k']['jpg']['url'],f'raw/tex/{t}_{b}.jpg'))
        else: print(t,list(d))
jobs.append(('https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/waternormals.jpg','raw/tex/water.jpg'))
with f.ThreadPoolExecutor(8) as x: list(x.map(lambda j:save(*j),jobs))
