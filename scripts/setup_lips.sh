#!/bin/bash
# MuseTalk 1.5 (MIT) with its own Python packages, no graphics card. Kept in the job cache, so this runs only once.
set -e
M=$HOME/musetalk; V=$HOME/musetalk-venv; H=https://huggingface.co
[ -f "$M/ready" ] && [ -x "$V/bin/python" ] && exit 0
rm -rf "$M" "$V"; git clone -q https://github.com/TMElyralab/MuseTalk "$M"; git -C "$M" checkout -q 0a89dec45a0192b824e3cf4daf96c239440c5ed8
mkdir -p "$M"/models/{musetalkV15,sd-vae,whisper}
g(){ curl -sfL --retry 3 -o "$M/models/$1" "$H/$2"; }
g musetalkV15/unet.pth TMElyralab/MuseTalk/resolve/main/musetalkV15/unet.pth & P1=$!
g musetalkV15/musetalk.json TMElyralab/MuseTalk/resolve/main/musetalkV15/musetalk.json & P2=$!
g sd-vae/config.json stabilityai/sd-vae-ft-mse/resolve/main/config.json & P3=$!
g sd-vae/diffusion_pytorch_model.bin stabilityai/sd-vae-ft-mse/resolve/main/diffusion_pytorch_model.bin & P4=$!
for f in config.json preprocessor_config.json pytorch_model.bin; do g whisper/$f openai/whisper-tiny/resolve/main/$f; done
python -m venv "$V"
"$V/bin/pip" install -q torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cpu
"$V/bin/pip" install -q diffusers==0.30.2 transformers==4.39.2 accelerate==0.28.0 einops==0.8.2 librosa==0.11.0 mediapipe==0.10.21 numpy==1.26.4 omegaconf huggingface_hub==0.24.7
for p in $P1 $P2 $P3 $P4; do wait $p; done
touch "$M/ready"
