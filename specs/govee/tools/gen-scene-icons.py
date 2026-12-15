import json, codecs, re, os, sys, html
SRC = sys.argv[1]; OUT = sys.argv[2]
def L(f): return json.loads(codecs.open(f, encoding='utf-8-sig').read())
def fix(n):
    try: n = n.encode('latin-1').decode('utf-8')
    except Exception: pass
    return n.replace('\xa0', ' ').strip()

# --- Pictogrammes originaux (grille 24, trait 1.6, currentColor) ---
P = {
 'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
 'sunrise': '<path d="M3 18h18M7.5 18a4.5 4.5 0 0 1 9 0M12 7v4M9.5 9.5 12 7l2.5 2.5M4.8 13.2l1.4 1M19.2 13.2l-1.4 1"/><path d="M6 21h12" opacity=".5"/>',
 'sunset': '<path d="M3 16h18M7.5 16a4.5 4.5 0 0 1 9 0M12 4v4M9.5 5.5 12 8l2.5-2.5M4.8 11.2l1.4 1M19.2 11.2l-1.4 1"/><path d="M5 19.5h14M8 22h8" opacity=".5"/>',
 'moon': '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/><path d="M16 4.5v2M15 5.5h2" opacity=".7"/>',
 'stars': '<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15.2l-1.8-4.6L5.5 9l4.7-1.4z"/><path d="M18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM5.5 15.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
 'cloud': '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5z"/>',
 'mist': '<path d="M4 8h12M7 12h13M4 16h11M9 20h8"/>',
 'rain': '<path d="M7 14.5h10a3.6 3.6 0 0 0 .5-7.15A5 5 0 0 0 7.9 6.5 4 4 0 0 0 7 14.5z"/><path d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>',
 'storm': '<path d="M7 14h10a3.6 3.6 0 0 0 .5-7.15A5 5 0 0 0 7.9 6 4 4 0 0 0 7 14z"/><path d="M12.5 14.5 10 18.5h3.5L11 22.5"/>',
 'sunrain': '<circle cx="8" cy="8" r="2.6"/><path d="M8 2.8v1M2.8 8h1M4.4 4.4l.7.7M11.6 4.4l-.7.7"/><path d="M10 16.5h8a3 3 0 0 0 .4-5.97A4.2 4.2 0 0 0 10.6 10 3.3 3.3 0 0 0 10 16.5z"/><path d="M12 19l-.7 2M16 19l-.7 2"/>',
 'snow': '<path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.5 4 12 6l2.5-2M9.5 20l2.5-2 2.5 2M4.3 10.4l3.1-.6-1-3M19.7 13.6l-3.1.6 1 3M4.3 13.6l3.1.6-1 3M19.7 10.4l-3.1-.6 1-3"/>',
 'wave': '<path d="M2.5 9c2.4 0 2.4-2 4.75-2S9.6 9 12 9s2.4-2 4.75-2S19.1 9 21.5 9M2.5 14c2.4 0 2.4-2 4.75-2S9.6 14 12 14s2.4-2 4.75-2 2.35 2 4.75 2M2.5 19c2.4 0 2.4-2 4.75-2S9.6 19 12 19s2.4-2 4.75-2 2.35 2 4.75 2"/>',
 'water': '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/><path d="M9 14.5a3 3 0 0 0 3 3" opacity=".7"/>',
 'tree': '<path d="M12 2.5 6 11h3l-4 6h14l-4-6h3z"/><path d="M12 17v4.5"/>',
 'leaf': '<path d="M5 19C5 10 10 5 20 4c-.5 10-5 15-14 15"/><path d="M5 19c3-4 6-7 10-10"/>',
 'flower': '<circle cx="12" cy="10" r="2.2"/><path d="M12 7.8C10.5 4 13.5 4 12 7.8M14.2 10c3.8-1.5 3.8 1.5 0 0M12 12.2c1.5 3.8-1.5 3.8 0 0M9.8 10c-3.8 1.5-3.8-1.5 0 0"/><path d="M12 12.5v9M12 18c-2-2.5-4.5-2.5-5.5-2 .5 2 3 3 5.5 2zM12 16.5c2-2.5 4.5-2.5 5.5-2-.5 2-3 3-5.5 2z"/>',
 'lotus': '<path d="M12 5c-2 2.5-2 7 0 10 2-3 2-7.5 0-10z"/><path d="M12 15c-2.5-.5-5.5-3-6-7 3 0 5 2.5 6 7zM12 15c2.5-.5 5.5-3 6-7-3 0-5 2.5-6 7z"/><path d="M4 18c3 1.5 13 1.5 16 0"/>',
 'flame': '<path d="M12 21.5a6.5 6.5 0 0 0 6.5-6.5c0-4.5-4-6.5-4.5-11-3 2-4.5 4.5-4.5 7-1-.5-1.8-1.5-2-2.8C6.2 10 5.5 12.4 5.5 15a6.5 6.5 0 0 0 6.5 6.5z"/><path d="M12 21.5a2.8 2.8 0 0 0 2.8-2.8c0-2-1.8-2.8-2.3-4.7-1.5 1-3.3 2.7-3.3 4.7a2.8 2.8 0 0 0 2.8 2.8z"/>',
 'mountain': '<path d="M2.5 20 9 9l3.5 5.5L15 11l6.5 9z"/><path d="M7.3 12l1.7 1.3L10.6 12" opacity=".7"/><circle cx="17.5" cy="5.5" r="1.8"/>',
 'desert': '<path d="M2.5 19c4-3.5 8-3.5 12 0M10 19c3.5-2.5 7.5-2.5 11.5 0"/><path d="M7 15V7.5a1.5 1.5 0 0 1 3 0V15M10 11h1.5A1.5 1.5 0 0 0 13 9.5V9M7 12H5.5A1.5 1.5 0 0 1 4 10.5V10"/><circle cx="18" cy="6" r="2"/>',
 'planet': '<circle cx="12" cy="12" r="5"/><path d="M7.3 10.2C3.6 11.6 1.8 13.5 2.6 15c1.3 2.3 8.4 1.2 13.9-2.4S22.700 5.6 21.400 4.200C20.600 3.300 18.600 3.700 16.200 5.100"/>',
 'galaxy': '<path d="M12 12c0-1.5 1.5-2.5 3-2 2 .7 2.2 3.5.8 5-2 2.2-6 2-7.8-.5-2.3-3-1-7.5 2.5-8.8 4.200-1.500 9 .8 10 5"/><path d="M12 12c0 1.5-1.5 2.5-3 2-2-.7-2.2-3.5-.8-5" opacity=".7"/><circle cx="12" cy="12" r=".6"/>',
 'meteor': '<circle cx="15.5" cy="15.5" r="3.5"/><path d="M3 3l8 8M6 2.5l6.5 6.5M2.5 6 9 12.5"/>',
 'earth': '<circle cx="12" cy="12" r="9"/><path d="M5 7.5c2 0 3 1 3 2.5s1.5 2 2.5 2 1.5 1.5 1 3-1 2.5-.5 4.5M14 3.3c-.5 1.5.5 2.700 2 2.700s2.500 1.300 2 3c-.3 1 .5 2 2 2"/>',
 'rainbow': '<path d="M2.5 18a9.5 9.5 0 0 1 19 0M6 18a6 6 0 0 1 12 0M9.5 18a2.5 2.5 0 0 1 5 0"/>',
 'heart': '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
 'gift': '<rect x="4" y="9" width="16" height="4" rx="1"/><path d="M5.5 13v7.5h13V13M12 9v11.5M12 9c-1.5-4-6-4-5.5-1.5S12 9 12 9zm0 0c1.5-4 6-4 5.5-1.5S12 9 12 9z"/>',
 'xmastree': '<path d="M12 2.5l2 3.5h-1.2l3.2 4.5h-1.8l4 5.5H5.8l4-5.5H8l3.2-4.5H10z"/><path d="M12 16v4M9 20.5h6"/><circle cx="10.5" cy="12.5" r=".5"/><circle cx="13.8" cy="9.3" r=".5"/>',
 'bell': '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5a2 2 0 0 0 4 0M12 3.5v2"/>',
 'cane': '<path d="M9.5 21.5V8a3.5 3.5 0 0 1 7 0v1.5"/><path d="M9.5 12l3-2M9.5 16.5l3-2M9.5 21l3-2M11 5.200l2.200 2.300" opacity=".7"/>',
 'pumpkin': '<path d="M12 7.5c-5.5-1.5-8.5 2-8.5 6s3 7 8.5 6c5.5 1 8.5-2 8.5-6s-3-7.5-8.5-6z"/><path d="M12 7.5c-2.500 2-2.500 10 0 12M12 7.5c2.500 2 2.500 10 0 12M12 7.5c0-2 1-3.500 2.500-4"/>',
 'ghost': '<path d="M5.5 21V10.5a6.5 6.5 0 0 1 13 0V21l-2.2-1.8L14 21l-2-1.8L10 21l-2.300-1.8z"/><circle cx="9.7" cy="11" r=".9"/><circle cx="14.3" cy="11" r=".9"/>',
 'egg': '<path d="M12 3c3.5 0 6.5 6 6.5 10.500a6.500 6.500 0 0 1-13 0C5.500 9 8.500 3 12 3z"/><path d="M6 13l2.500-1.500L11 13l2.500-1.500L16 13l2-1" opacity=".8"/>',
 'firework': '<path d="M12 12V3M12 12l6.4-6.4M12 12h9M12 12l6.4 6.4M12 12v9M12 12l-6.4 6.4M12 12H3M12 12 5.6 5.6"/><circle cx="12" cy="12" r="1.2"/>',
 'party': '<path d="M3.5 20.5 8 7l9 9z"/><path d="M14 5.5c1-1.500 2.500-1.500 3 0M18 10c1.500-.5 2.500.5 2 2M13.500 2.500v1.500M21.500 7H20M19 3.500l-1 1"/>',
 'fish': '<path d="M3 12c3.5-5 10-6.5 14 0-4 6.500-10.500 5-14 0z"/><path d="M17 12l4-3.500v7z"/><circle cx="7" cy="11" r=".8"/>',
 'butterfly': '<path d="M12 7v12"/><path d="M12 10C9 4.500 3.500 4.500 4 9c.3 2.500 3 3.500 8 3zM12 10c3-5.500 8.500-5.500 8 -1-.3 2.500-3 3.500-8 3zM12 12.500c-4 0-6.500 1.500-5.500 4 1 2.200 4 1.500 5.500-2M12 12.500c4 0 6.500 1.500 5.500 4-1 2.200-4 1.500-5.500-2"/>',
 'jelly': '<path d="M5 12a7 7 0 0 1 14 0z"/><path d="M8 12c0 3-1.500 4-1 7M11 12c0 3.500 1 5 0 8.500M13.500 12c0 3 1.500 4.500.5 7.500M16.500 12c0 2.500 1 3.500.5 6"/>',
 'book': '<path d="M12 6.500C10 5 6.500 4.500 3.500 5v13.500c3-.5 6.500 0 8.500 1.500 2-1.500 5.500-2 8.500-1.500V5c-3-.5-6.500 0-8.500 1.500zM12 6.500V20"/>',
 'bulb': '<path d="M9 17.500h6M10 20.500h4M12 3a6 6 0 0 0-3.600 10.800c.6.500 1 1.200 1 2V17h5.200v-1.200c0-.8.4-1.500 1-2A6 6 0 0 0 12 3z"/>',
 'nightlight': '<path d="M15.500 13.500A5.500 5.500 0 0 1 9 7a5.500 5.500 0 1 0 6.500 6.500z"/><path d="M4 20.500h16" opacity=".6"/>',
 'leisure': '<path d="M5 11h11v3a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 12h1.500a2 2 0 0 1 0 4H16M8.500 3.500c-1 1.500 1 2 0 4M12 3.500c-1 1.500 1 2 0 4"/>',
 'city': '<path d="M3 21V11h5v10M8 21V5h7v16M15 21V9h6v12M2 21h20"/><path d="M10.500 8h2M10.500 11h2M10.500 14h2M17.500 12h1.500M17.500 15h1.500M5 14h1M5 17h1"/>',
 'cyber': '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.500" y="9.500" width="5" height="5" rx=".6"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
 'palette': '<path d="M12 3a9 9 0 0 0 0 18c1.300 0 2-1 1.500-2.200-.6-1.300.3-2.800 1.800-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z"/><circle cx="7.500" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.500" r="1"/>',
 'pyramid': '<path d="M2.500 20 11 5l8.500 15z"/><path d="M11 5l2.500 15M14 20l7.500 0" opacity=".7"/>',
 'windmill': '<path d="M10 21l1-9h2l1 9"/><path d="M12 11 6 5M12 11l6-6M12 11l-6 6M12 11l6 6" /><circle cx="12" cy="11" r="1"/>',
 'snake': '<path d="M4 18h9a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/><path d="M16 6h2.500l1.500-1M18.500 6l1.500 1"/><circle cx="16.700" cy="5.300" r=".4"/>',
 'rings': '<circle cx="9" cy="12" r="5"/><circle cx="15" cy="12" r="5"/>',
 'zen': '<path d="M12 20.500c-4 0-7-1.200-7-2.700S8 15 12 15s7 1.300 7 2.800-3 2.700-7 2.700z"/><path d="M12 15c-2.700 0-4.500-.8-4.500-1.900S9.300 11 12 11s4.500.9 4.500 2.100S14.700 15 12 15zM12 11c-1.600 0-2.700-.6-2.700-1.400S10.400 8 12 8s2.700.7 2.700 1.600S13.600 11 12 11z"/><path d="M12 3.500v2"/>',
 'mask': '<path d="M3 8c3-1 15-1 18 0 0 5-2.500 8-5 8-1.500 0-2.500-1.500-4-1.500S9.500 16 8 16c-2.500 0-5-3-5-8z"/><path d="M7 10.500c1-.7 2-.7 3 0M14 10.500c1-.7 2-.7 3 0"/>',
 'breathe': '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6" opacity=".6"/><circle cx="12" cy="12" r="9" opacity=".3"/>',
 'gradient': '<rect x="3.500" y="3.500" width="17" height="17" rx="3"/><path d="M3.500 15 15 3.500M3.500 20 20 3.500M9 20.500 20.500 9" opacity=".6"/>',
 'spark': '<path d="M12 2.500 13.700 9 20 12l-6.300 3L12 21.500 10.300 15 4 12l6.300-3z"/>',
 'train': '<rect x="6" y="3" width="12" height="14" rx="3"/><path d="M6 10h12M9 20.500l1.500-3.500M15 20.500 13.500 17"/><circle cx="9" cy="13.500" r=".8"/><circle cx="15" cy="13.500" r=".8"/>',
 'pot': '<path d="M4 11h16v2a7 7 0 0 1-7 7h-2a7 7 0 0 1-7-7z"/><path d="M2.500 11h19M9 4c-1 1.500 1 2.500 0 4.500M12.500 4c-1 1.500 1 2.500 0 4.500M16 4c-1 1.500 1 2.500 0 4.500"/>',
 'feather': '<path d="M20 4C12 4 6 10 6 18l-2 2.500"/><path d="M20 4c0 8-5 13-13 13M14.500 9.500 9 15M12 8.500h4M15.500 12h-3"/>',
 'cave': '<path d="M2.500 20h19M4 20C4 11 7.500 5 12 5s8 6 8 15"/><path d="M9 20c0-3 1.300-5.500 3-5.500s3 2.500 3 5.500M8 8l1 3M16 8l-1 3M12 5v3"/>',
 'firefly': '<circle cx="12" cy="13.500" r="3"/><path d="M12 10.500V7M10 4.500l2 2.500 2-2.500M9 13.500 4 10M15 13.500l5-3.500"/><path d="M5 18.500h.01M19 17.500h.01M8 21h.01M17 21.500h.01" stroke-width="2.400"/>',
 'cube': '<path d="M12 2.500 20.500 7.200v9.600L12 21.500 3.500 16.800V7.200z"/><path d="M3.500 7.200 12 12l8.500-4.800M12 12v9.500M7.700 4.800l8.500 4.800M16.300 4.800l-8.500 4.800" opacity=".7"/>',
 'music': '<path d="M9 18V5l11-2v13"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="17.500" cy="16" r="2.500"/>',
}

# --- Palettes (dégradé 2 couleurs) ---
PAL = {
 'dawn': ('#FFB36B','#FF6F91'), 'dusk': ('#FF8A3D','#8E44AD'), 'sun': ('#FFD45C','#FF9F1C'),
 'sky': ('#7FD3FF','#3A7BD5'), 'ocean': ('#2BC0E4','#1E3C72'), 'forest': ('#7ED957','#1E6F5C'),
 'spring': ('#B8F28C','#FF9FCF'), 'summer': ('#FFE259','#FFA751'), 'fall': ('#F7B733','#B34700'),
 'winter': ('#E0F2FF','#7AA7D9'), 'snow': ('#FFFFFF','#9EC9F5'), 'fire': ('#FFC837','#E52D27'),
 'rain': ('#89A8C8','#3E5470'), 'storm': ('#8E9EAB','#2C3E50'), 'night': ('#3A3F8F','#0F1030'),
 'space': ('#7F53AC','#1B1036'), 'mars': ('#FF7B54','#7A1F0E'), 'earth': ('#4FC3F7','#2E7D32'),
 'neon': ('#00F0FF','#FF00C8'), 'rainbow': ('#FF5F6D','#4FACFE'), 'xmas': ('#E53935','#1B5E20'),
 'halloween': ('#FF8C1A','#4A148C'), 'love': ('#FF6B9A','#C2185B'), 'party': ('#F9D423','#FF4E50'),
 'zen': ('#A8E6CF','#5C7AEA'), 'white': ('#FFFFFF','#FFE7C2'), 'warm': ('#FFE0A8','#FFB25B'),
 'calm': ('#C3B1E1','#6A5ACD'), 'gold': ('#FFE29A','#C98A1B'), 'mist': ('#E6E9F0','#9AA5B8'),
 'aqua': ('#7FFFD4','#1CA7EC'), 'desert': ('#FFD194','#D1913C'),
}

# (motif regex, pictogramme, palette, catégorie). Le premier qui correspond gagne.
R = [
 (r'volcano', 'mountain','fire','Nature'),
 (r'dandelion|herbal|peach', 'flower','spring','Nature'),
 (r'wheat|cornfield|haystack', 'leaf','summer','Nature'),
 (r'lightning', 'storm','storm','Météo'),
 (r'thick fog|red mist', 'mist','mist','Météo'),
 (r'cloudy day|colorful clouds|clear sky', 'cloud','sky','Météo'),
 (r'windy day', 'mist','sky','Météo'),
 (r'father.s day|mother.s day|blessing', 'gift','love','Fêtes'),
 (r'unspoken love|passion|sweet|care$|fascination', 'heart','love','Ambiance'),
 (r'ice drinks', 'party','aqua','Ambiance'),
 (r'skyline', 'city','dusk','Ambiance'),
 (r'stream', 'water','aqua','Nature'),
 (r'twilight|dusk', 'sunset','dusk','Nature'),
 (r'mild|^blue$|gleam', 'breathe','calm','Ambiance'),
 (r'rainbow circle', 'rainbow','rainbow','Dynamique'),
 (r'sunrise|morning$|morning mist', 'sunrise','dawn','Nature'),
 (r'sunset tide|sunset beach', 'sunset','dusk','Nature'),
 (r'sunset glow|sunset|evening', 'sunset','dusk','Nature'),
 (r'lunar eclipse|moonlight|^night$|night light', 'moon','night','Ambiance'),
 (r'aurora', 'stars','neon','Nature'),
 (r'rainbow', 'rainbow','rainbow','Dynamique'),
 (r'forest|grassland|field|hills|mountain forest|sky$|^sky', 'tree','forest','Nature'),
 (r'falling leaves|^fall$', 'leaf','fall','Saisons'),
 (r'^spring', 'flower','spring','Saisons'),
 (r'^summer$', 'sun','summer','Saisons'),
 (r'^winter$|winter cottage|glacier|snowy mountain|accumulated snow|snow house', 'snow','winter','Saisons'),
 (r'snow ?flake', 'snow','snow','Nature'),
 (r'lotus', 'lotus','zen','Nature'),
 (r'flower field|falling petals|cherry|sunflower|mother', 'flower','spring','Nature'),
 (r'desert', 'desert','desert','Nature'),
 (r'waterfall|river|lake|clear lake', 'water','aqua','Nature'),
 (r'ocean|wave|beach|tide', 'wave','ocean','Nature'),
 (r'thunderstorm', 'storm','storm','Météo'),
 (r'sunny rain', 'sunrain','sky','Météo'),
 (r'rain|sprinkle', 'rain','rain','Météo'),
 (r'mist|fog|nimbostratus|cirrostratus', 'mist','mist','Météo'),
 (r'cloud|cumul|cirro|altocumulus|breeze', 'cloud','sky','Météo'),
 (r'sunshine|^sunny$|afternoon|sunlit', 'sun','sun','Météo'),
 (r'solar flare', 'sun','fire','Espace'),
 (r'^earth$', 'earth','earth','Espace'),
 (r'mars', 'planet','mars','Espace'),
 (r'saturn|uranus|planet|venus|jupiter|rings$', 'planet','space','Espace'),
 (r'meteor', 'meteor','space','Espace'),
 (r'nebula|milky|galaxy|cosmos|cosmic|interstellar|space', 'galaxy','space','Espace'),
 (r'starry|firefly', 'firefly' if False else 'stars','night','Ambiance'),
 (r'cyber', 'cyber','neon','Dynamique'),
 (r'neon city', 'city','neon','Dynamique'),
 (r'delicate arch|pyramid', 'pyramid','desert','Art'),
 (r'greedy snake', 'snake','neon','Dynamique'),
 (r'christmas tree|classic christmas|christmas eve|christmas b$|^christmas$', 'xmastree','xmas','Fêtes'),
 (r'bell', 'bell','xmas','Fêtes'),
 (r'candy cane|christmas stripe', 'cane','xmas','Fêtes'),
 (r'gift|stocking|bauble|wreath|santa|gingerbread|christmas', 'gift','xmas','Fêtes'),
 (r'pumpkin|thanksgiving', 'pumpkin','halloween','Fêtes'),
 (r'halloween|ghost|graveyard|poison|bats|witch', 'ghost','halloween','Fêtes'),
 (r'easter', 'egg','spring','Fêtes'),
 (r'firework', 'firework','party','Fêtes'),
 (r'party|carnival|dance', 'party','party','Fêtes'),
 (r'valentine|heartbeat|romantic|mother.s hug', 'heart','love','Ambiance'),
 (r'patrick', 'leaf','forest','Fêtes'),
 (r'white light', 'bulb','white','Éclairage'),
 (r'reading', 'book','warm','Éclairage'),
 (r'leisure|accompany', 'leisure','warm','Ambiance'),
 (r'flame|^fire$', 'flame','fire','Nature'),
 (r'goldfish|fish tank', 'fish','aqua','Vivant'),
 (r'butterfly', 'butterfly','spring','Vivant'),
 (r'jellyfish', 'jelly','ocean','Vivant'),
 (r'meditation|soothing|healing|peaceful|refreshing', 'zen','zen','Ambiance'),
 (r'mysterious|dreamland|dreamlike', 'mask','calm','Ambiance'),
 (r'mona lisa|starry night|graffiti|smudge', 'palette','gold','Art'),
 (r'windmill', 'windmill','sky','Art'),
 (r'train', 'train','calm','Vivant'),
 (r'kitchen', 'pot','warm','Ambiance'),
 (r'feather', 'feather','calm','Nature'),
 (r'karst|cave', 'cave','earth','Nature'),
 (r'firefly', 'firefly','night','Nature'),
 (r'rubik|cube', 'cube','rainbow','Dynamique'),
 (r'breathe', 'breathe','calm','Dynamique'),
 (r'gradient|interlaced|swing|slow edge|flash', 'gradient','neon','Dynamique'),
 (r'joyful', 'spark','party','Ambiance'),
 (r'illumination|^light$|^study$|^work$', 'bulb','white','Éclairage'),
 (r'blue sky', 'cloud','sky','Météo'),
 (r'relax|tenderness|warm$|release', 'leisure','warm','Ambiance'),
 (r'radiance|celebration|cheerful|energetic|poppin|candy', 'spark','party','Ambiance'),
 (r'ribbon|flow|ripple|tunnel|split|color split|crossing|rush|racing|stacking|strike|fight|daze', 'gradient','neon','Dynamique'),
 (r'garden|journey of flowers|rustling', 'flower','forest','Nature'),
 (r'clear lake|downpour', 'water','aqua','Nature'),
 (r'movie', 'mask','night','Ambiance'),
 (r'bubble|bouncing|marbles', 'breathe','aqua','Dynamique'),
 (r'drinks', 'party','party','Fêtes'),
 (r'profound', 'zen','calm','Ambiance'),
 (r'gary|judy|nick|zdp', 'spark','neon','Zootopia 2'),
]
def classify(n):
    k = n.lower()
    for rx, ic, pal, cat in R:
        if re.search(rx, k): return ic, pal, cat
    return 'spark', 'calm', 'Autres'

def svg(n, ic, pal, size=64):
    a, b = PAL[pal]; gid = 'g' + re.sub(r'[^a-z0-9]', '', n.lower())
    dark = pal in ('white','snow','winter','mist','warm','gold','summer','spring','dawn','desert','aqua')
    fg = '#1E2230' if dark else '#FFFFFF'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="{size}" height="{size}" role="img" aria-label="{html.escape(n)}">'
            f'<defs><linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>'
            f'<rect class="bg" width="64" height="64" rx="18" fill="url(#{gid})"/>'
            f'<rect x="1" y="1" width="62" height="62" rx="17" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="1"/>'
            f'<g class="ic" transform="translate(14 14) scale(1.5)"><g class="pk pk-{ic}" fill="none" stroke="{fg}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">{P[ic]}</g></g></svg>')

devices = {}
for f in sorted(os.listdir(SRC)):
    if f.startswith('scenes_'):
        j = L(os.path.join(SRC, f)); sku = j['payload']['sku']
        for c in j['payload']['capabilities']:
            for o in c['parameters']['options']:
                devices.setdefault(sku, []).append((fix(o['name']), o['value']))
for f in sorted(os.listdir(SRC)):
    # Bibliothèque NON OFFICIELLE de l'app (lampes pas encore dans le compte)
    if f.startswith('app-library_'):
        sku = f[len('app-library_'):-5]
        if sku in devices: continue
        j = L(os.path.join(SRC, f))
        for c in (j.get('data') or {}).get('categories', []):
            for sc in c.get('scenes', []):
                le = (sc.get('lightEffects') or [{}])[0]
                devices.setdefault(sku, []).append((fix(sc['sceneName']), {'id': sc.get('sceneId'), 'paramId': le.get('scenceParamId'), 'goveeCategory': fix(c.get('categoryName', '')), 'source': 'app-library'}))

os.makedirs(os.path.join(OUT, 'pictos'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'scenes'), exist_ok=True)
for k, v in P.items():
    open(os.path.join(OUT, 'pictos', f'{k}.svg'), 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">{v}</svg>\n')

catalog = {'palettes': PAL, 'devices': {}}
names = {}
for sku, scenes in devices.items():
    lst = []
    for n, val in scenes:
        ic, pal, cat = classify(n)
        slug = re.sub(r'[^a-z0-9]+', '-', n.lower()).strip('-')
        names[slug] = (n, ic, pal, cat)
        lst.append({'name': n, 'slug': slug, 'id': val['id'], 'paramId': val['paramId'], 'picto': ic, 'palette': pal, 'category': cat, 'source': val.get('source', 'openapi'), 'goveeCategory': val.get('goveeCategory')})
    catalog['devices'][sku] = lst
for slug, (n, ic, pal, cat) in names.items():
    open(os.path.join(OUT, 'scenes', f'{slug}.svg'), 'w').write(svg(n, ic, pal) + '\n')
json.dump(catalog, open(os.path.join(OUT, 'scenes-catalog.json'), 'w'), ensure_ascii=False, indent=1)

# Galerie
PUBLIC = {  # scènes firmware publiées par govee-local-api (model_scenes.json), sans id cloud
 'H60A6': ['White Light','Illumination','Blue Sky & White Clouds','Relax','Peaceful','Radiance','Ribbon','Garden','Sunset','Color Split','Clear Lake'],
 'H1250': ['White Light','Illumination'],
}
for sku, ns in PUBLIC.items():
    if sku in catalog['devices']: continue
    lst = []
    for n in ns:
        ic, pal, cat = classify(n); slug = re.sub(r'[^a-z0-9]+', '-', n.lower()).strip('-')
        names[slug] = (n, ic, pal, cat)
        open(os.path.join(OUT, 'scenes', f'{slug}.svg'), 'w').write(svg(n, ic, pal) + '\n')
        lst.append({'name': n, 'slug': slug, 'id': None, 'paramId': None, 'picto': ic, 'palette': pal, 'category': cat, 'source': 'firmware-public'})
    catalog['devices'][sku] = lst
json.dump(catalog, open(os.path.join(OUT, 'scenes-catalog.json'), 'w'), ensure_ascii=False, indent=1)
labels = {'H1270': 'Plafonnier Lab — Ceiling Light Ultra (H1270)', 'H6022': 'Table Lamp 1 — Table Lamp 2 (H6022)',
          'H1250': 'Ceiling Light Pro 46 cm (H1250) — pas encore possédée', 'H60A6': 'RGBICWW Ceiling Light Pro 38 cm (H60A6) — pas encore possédée'}
SRCLBL = {'openapi': 'liste complète, API officielle', 'app-library': 'catalogue complet de l’app (non officiel)', 'firmware-public': 'partiel : scènes firmware seulement, catalogue complet à récupérer'}
order = ['Nature','Saisons','Météo','Espace','Ambiance','Éclairage','Vivant','Art','Dynamique','Fêtes','Zootopia 2','Autres']
out = ['<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Icônes des scènes Govee — AVANTIUM</title><style>',
 ':root{--bg:#14161c;--card:#1d2028;--line:#2a2e39;--tx:#e8eaf0;--mu:#8c93a4}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}',
 'header{padding:32px 32px 8px}h1{font-size:22px;margin:0 0 6px;font-weight:600}header p{color:var(--mu);margin:0;max-width:760px}',
 'section{padding:8px 32px 24px}h2{font-size:16px;font-weight:600;margin:24px 0 4px}h3{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--mu);margin:18px 0 10px;font-weight:600}',
 '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px}.t{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 6px 10px;text-align:center;transition:transform .15s,border-color .15s}',
 '.t:hover{transform:translateY(-2px);border-color:#3b4150}.t svg{display:block;margin:0 auto 8px}.t span{font-size:12px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
 '.pic{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px}.p{color:var(--tx);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 4px;text-align:center;font-size:11px;color:var(--mu)}.p svg{width:28px;height:28px;display:block;margin:0 auto 6px;color:var(--tx)}',

 '.pk{transform-box:fill-box;transform-origin:center}.t svg .bg{transition:filter .4s}',
 '.t:hover .bg,.t.on .bg{animation:hue 6s ease-in-out infinite}',
 '@keyframes hue{50%{filter:saturate(1.25) brightness(1.08) hue-rotate(-12deg)}}',
 '@keyframes spin{to{transform:rotate(360deg)}}@keyframes floatx{50%{transform:translateX(1.5px)}}@keyframes floaty{50%{transform:translateY(-1.5px)}}',
 '@keyframes pulse{50%{transform:scale(1.12)}}@keyframes flick{0%,100%{transform:scale(1) skewX(0)}30%{transform:scale(1.05,1.1) skewX(-3deg)}60%{transform:scale(.97,1.04) skewX(2deg)}}',
 '@keyframes twinkle{50%{opacity:.45;transform:scale(.9)}}@keyframes rise{0%{transform:translateY(2px)}50%{transform:translateY(-1px)}100%{transform:translateY(2px)}}@keyframes sway{50%{transform:rotate(6deg)}}@keyframes drift{0%,100%{transform:translateX(-1.5px)}50%{transform:translateX(1.5px)}}',
 '.t:hover .pk,.t.on .pk{animation:floaty 3s ease-in-out infinite}',
 '.t:hover .pk-sun,.t.on .pk-sun,.t:hover .pk-windmill,.t.on .pk-windmill,.t:hover .pk-galaxy,.t.on .pk-galaxy,.t:hover .pk-snow,.t.on .pk-snow{animation:spin 12s linear infinite}',
 '.t:hover .pk-heart,.t.on .pk-heart,.t:hover .pk-breathe,.t.on .pk-breathe,.t:hover .pk-bulb,.t.on .pk-bulb,.t:hover .pk-firework,.t.on .pk-firework{animation:pulse 2.4s ease-in-out infinite}',
 '.t:hover .pk-flame,.t.on .pk-flame{animation:flick 1.2s ease-in-out infinite;transform-origin:50% 100%}',
 '.t:hover .pk-stars,.t.on .pk-stars,.t:hover .pk-firefly,.t.on .pk-firefly,.t:hover .pk-spark,.t.on .pk-spark{animation:twinkle 1.8s ease-in-out infinite}',
 '.t:hover .pk-sunrise,.t.on .pk-sunrise{animation:rise 3.5s ease-in-out infinite}',
 '.t:hover .pk-wave,.t.on .pk-wave,.t:hover .pk-fish,.t.on .pk-fish,.t:hover .pk-mist,.t.on .pk-mist,.t:hover .pk-cloud,.t.on .pk-cloud,.t:hover .pk-meteor,.t.on .pk-meteor{animation:drift 3s ease-in-out infinite}',
 '.t:hover .pk-tree,.t.on .pk-tree,.t:hover .pk-leaf,.t.on .pk-leaf,.t:hover .pk-flower,.t.on .pk-flower,.t:hover .pk-bell,.t.on .pk-bell,.t:hover .pk-butterfly,.t.on .pk-butterfly{animation:sway 2.6s ease-in-out infinite;transform-origin:50% 100%}',
 '.t:hover .pk-planet,.t.on .pk-planet{animation:sway 4s ease-in-out infinite}',
 '.t.on{border-color:#6d7bff;box-shadow:0 0 0 1px #6d7bff inset,0 8px 24px -10px #6d7bff}',
 '@media (prefers-reduced-motion:reduce){.pk,.bg{animation:none!important}}',
  '</style></head><body><header><h1>Icônes des scènes Govee</h1><p>Proposition pour le panneau AVANTIUM : icônes originales en SVG (pictogramme au trait sur dégradé), générées à partir des scènes renvoyées par l’API officielle Govee pour tes lampes. Les catégories sont les nôtres. Survole une icône pour voir l’animation ; clique pour la marquer « scène active » (elle reste animée, comme dans le panneau).</p></header>']
for sku, lst in catalog['devices'].items():
    src = SRCLBL.get(lst[0]['source'], '') if lst else ''
    out.append(f'<section><h2>{html.escape(labels.get(sku, sku))} · {len(lst)} scènes <small style="color:var(--mu);font-weight:400">· {src}</small></h2>')
    for cat in order:
        items = [s for s in lst if s['category'] == cat]
        if not items: continue
        out.append(f'<h3>{cat} · {len(items)}</h3><div class="grid">')
        for s in items:
            out.append(f'<div class="t" title="{html.escape(s["name"])} · id {s["id"]}">{svg(s["name"]+sku, s["picto"], s["palette"], 56)}<span>{html.escape(s["name"])}</span></div>')
        out.append('</div>')
    out.append('</section>')
out.append(f'<section><h2>Pictogrammes de base · {len(P)}</h2><div class="pic">')
for k, v in P.items():
    out.append(f'<div class="p"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">{v}</svg>{k}</div>')
out.append('</div></section><script>document.querySelectorAll(".t").forEach(t=>t.onclick=()=>{document.querySelectorAll(".t.on").forEach(x=>x!==t&&x.classList.remove("on"));t.classList.toggle("on")})</script></body></html>')
open(os.path.join(OUT, 'galerie.html'), 'w').write('\n'.join(out))
from collections import Counter
print({s: Counter(x['category'] for x in l) for s, l in catalog['devices'].items()})
print('autres:', sorted({x['name'] for l in catalog['devices'].values() for x in l if x['category']=='Autres'}))
print(len(names), 'scènes uniques')
