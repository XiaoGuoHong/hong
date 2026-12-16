import json, sys, os
from PIL import Image, ImageDraw, ImageFont

root = '/home/hong/code/Site'
out = os.path.join(root, 'perf-results/screenshots')

def nearest(shots, target):
    return min(shots, key=lambda s: abs(s['rel'] - target))

def build(profile, trans, folder_base, folder_final, outfile):
    base = json.load(open(os.path.join(root, 'perf-results/flicker-baseline.json')))
    final = json.load(open(os.path.join(root, 'perf-results/flicker-final.json')))
    rows = [('baseline', base, folder_base), ('final', final, folder_final)]
    picks = []
    for name, data, folder in rows:
        t = next(x for x in data['profiles'][profile]['transitions'] if x['id'] == trans)
        click = t['summary']['clickRel']
        vt = [f['t'] for f in t['frames'] if f['vt']]
        vt_start = min(vt) - click if vt else 0
        vt_end = max(vt) - click if vt else 400
        targets = [-40, vt_start + (vt_end - vt_start) * 0.28, vt_start + (vt_end - vt_start) * 0.6, vt_end - 10, vt_end + 280]
        chosen = [nearest(t['shots'], x) for x in targets]
        picks.append((name, folder, chosen))
    thumbs = []
    for name, folder, chosen in picks:
        row = []
        for idx, s in enumerate(chosen):
            path = os.path.join(root, 'perf-results/screenshots', folder, s['file'])
            im = Image.open(path).convert('RGB')
            im.thumbnail((560, 380))
            canvas = Image.new('RGB', (im.width, im.height + 26), (20, 20, 20))
            canvas.paste(im, (0, 26))
            d = ImageDraw.Draw(canvas)
            d.text((6, 6), f"{name} {s['rel']}ms  {s['file'].split('-')[-1]}", fill=(240, 240, 240))
            row.append(canvas)
        thumbs.append(row)
    w = max(sum(im.width for im in row) for row in thumbs)
    h = sum(max(im.height for im in row) for row in thumbs)
    sheet = Image.new('RGB', (w, h), (10, 10, 10))
    y = 0
    for row in thumbs:
        x = 0
        rh = max(im.height for im in row)
        for im in row:
            sheet.paste(im, (x, y))
            x += im.width
        y += rh
    sheet.save(outfile, quality=82)
    print('wrote', outfile, sheet.size)

os.makedirs(out, exist_ok=True)
build('desktop-slow', 'blog-archive', 'flicker-baseline', 'flicker-final', os.path.join(out, 'flicker-compare-desktop.jpg'))
build('mobile-slow', 'blog-archive', 'flicker-baseline', 'flicker-final', os.path.join(out, 'flicker-compare-mobile.jpg'))