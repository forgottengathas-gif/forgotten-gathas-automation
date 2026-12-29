# Credits: Forgotten Gathas

All assets are free and safe for commercial use.

## Brand (2026-11-13)
- Logo, YouTube banner, FB cover: own designs (SVG/HTML, rendered with headless Chrome).
- Banner/cover background: AI image, FLUX.2 klein 4B (Apache-2.0) on Cloudflare Workers AI, own prompt.
- Fonts (Google Fonts, SIL Open Font License): Cinzel, Cinzel Decorative, Tiro Devanagari Hindi, Rozha One, Mukta.

## Videos
- Voice: Gemini TTS "Charon" (Google AI Studio, own account).
- Images: FLUX.2 klein 4B (Apache-2.0) on Cloudflare Workers AI.
- Music / SFX: to be listed per track as the pipeline is built (Mixkit free licence).

## Rebuild 2026-12-28
- Pictures: FLUX.2 klein 4B (Apache-2.0) on Cloudflare Workers AI, own prompts; all people are invented faces, no real person.
- Moving clips + their natural sound and spoken lines: MiniMax H3 Turbo (INT8, Wan2GP) on our own free Kaggle GPU.
- Sharpening: Real-ESRGAN general x4v3 (BSD-3-Clause). Depth camera: Depth-Anything-V2-Small (Apache-2.0).
- Voice: Gemini TTS "Algenib" (own Google AI Studio account).
- Music: "Shadows of Conflict", "Lethal Assault Force", "The Brink of War": the owner's own tracks (Google Flow), kept in his Drive, not in this repo.
- Font: Khand Bold (Google Fonts, SIL Open Font License, `fonts/khand-OFL.txt`).
- Host picture `assets/host.jpg`: own AI picture, an invented person.

## Motion graphics (2026-12-28)
- Map flight pictures: Sentinel-2 cloudless 2016, https://s2maps.eu by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0. **Credit line must be in the description of every video that shows the flight.**
- Map flight heights: Terrain Tiles on AWS Open Data (Mapzen/Tilezen; SRTM and GMTED2010 courtesy of the U.S. Geological Survey, ETOPO1 courtesy of NOAA, and others).
- Place search: OpenStreetMap Nominatim, © OpenStreetMap contributors, ODbL.
- Golden 3D names (`gold_title.py`): own code, font Khand (SIL OFL), depth by Depth-Anything-V2-Small (Apache-2.0).

## 3D graphics, talking characters, moving clips (2026-12-28)
- three.js (MIT) draws `graphics/build.html` and `graphics/many.html`; all models in them are our own code.
- MuseTalk 1.5 (MIT code and weights, commercial use allowed), face points from MediaPipe (Apache-2.0), sd-vae-ft-mse (MIT), Whisper tiny (MIT).
- Wan 2.2 (Apache-2.0) for moving clips; Khand (OFL) for the golden numbers.

- Moving shots and start pictures: Agnes Video 2.5 Flash and Agnes Image 2.5 Flash (agnes-ai.com; their terms give the user the output, AI use is disclosed in the description)
- Colour looks (assets/luts): our own, made by scripts/make_luts.py
- Thumbnail emojis: drawn by ourselves (`scripts/emoji.js`), no outside licence.
