"""Renders work/texts.json to work/n<i>.wav (called by capture.mjs). Same pipeline as hackathon-kit/tools/demo-video:
Kokoro (neural, local) if models/ holds kokoro.int8.onnx + voices.bin, otherwise macOS `say`. Voice: $VOICE (default af_heart)."""
import json, os, subprocess
here = os.path.dirname(os.path.abspath(__file__)); work = os.path.join(here, "work")
texts = json.load(open(os.path.join(work, "texts.json")))
model, voices = os.path.join(here, "models", "kokoro.int8.onnx"), os.path.join(here, "models", "voices.bin")
if os.path.exists(model) and os.path.exists(voices):
    import soundfile as sf
    from kokoro_onnx import Kokoro
    k, voice = Kokoro(model, voices), os.environ.get("VOICE", "af_heart")
    for i, t in enumerate(texts):
        a, sr = k.create(t, voice=voice, speed=1.0, lang="en-us"); sf.write(os.path.join(work, f"n{i}.wav"), a, sr)
    print("narration: kokoro", voice)
else:
    voice = os.environ.get("VOICE", "Daniel")
    for i, t in enumerate(texts):
        aiff = os.path.join(work, f"n{i}.aiff")
        subprocess.run(["say", "-v", voice, "-r", "170", "-o", aiff, t], check=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", aiff, os.path.join(work, f"n{i}.wav")], check=True)
    print("narration: macOS say", voice, "(see apps/demo-shop/media/README for the Kokoro voice)")
