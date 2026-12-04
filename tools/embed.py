#!/usr/bin/env python3
"""Assemble the single-file game page from src/ and the compiled wasm module.

Writes two files:
  index.html                     the installable site, served from the repository root
  build/three-at-the-table.html  the same game without the install extras, for hosting
                                 anywhere as one file (for example as a Claude artifact)
"""
import base64
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'src'


def read(name):
    return (SRC / name).read_text(encoding='utf-8')


def swap(text, marker, value):
    assert text.count(marker) == 1, f'{marker!r} should appear exactly once'
    return text.replace(marker, value)


shader = read('shader.wgsl')
assert '`' not in shader and '${' not in shader, 'shader.wgsl is pasted into a JS template string'
wasm = base64.b64encode((ROOT / 'build' / 'game.wasm').read_bytes()).decode()

app = swap(read('app.js'), '__WGSL__', shader.rstrip('\n'))
app = swap(app, '__WASM_B64__', wasm)
assert '</script' not in app.lower(), 'app.js is pasted into a <script> element'
style = read('style.css')
assert '</style' not in style.lower(), 'style.css is pasted into a <style> element'

page = swap(read('page.html'), '<!--@include style.css-->\n', style)
page = swap(page, '<!--@include app.js-->\n', app)

# Installable site: manifest link, icons, safe-area viewport, service worker and install prompt.
site = swap(page, '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">')
site = swap(site, '<!--PWA_HEAD-->', read('pwa/head.html').strip())
site = swap(site, '/*PWA_JS*/', read('pwa/install.js').strip())
(ROOT / 'index.html').write_text(site, encoding='utf-8')

# Plain single file: no manifest, no service worker.
plain = swap(page, '<!--PWA_HEAD-->\n', '')
plain = swap(plain, '/*PWA_JS*/\n', '')
(ROOT / 'build' / 'three-at-the-table.html').write_text(plain, encoding='utf-8')

print(f'index.html {len(site)} bytes, build/three-at-the-table.html {len(plain)} bytes, wasm {len(wasm) * 3 // 4} bytes')
