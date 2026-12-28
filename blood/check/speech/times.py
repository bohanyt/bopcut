"""When each word of the clips is said, by another model that is told the text: python times.py CLIPS

Writes CLIPS/times.json, {"c0": [[word, start, end], ...]}. A text with a digit is left out, since the
letters of the number are not known. The model learnt English letters; it only places a known text here.
"""
import json
import re
import sys

import numpy as np
import torch
import torchaudio

folder = sys.argv[1]
bundle = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model = bundle.get_model().eval()
place = {letter: i for i, letter in enumerate(bundle.get_labels())}
out = {}
for clip in json.load(open(f"{folder}/clips.json", encoding="utf-8")):
    words = re.sub(r"[^\w\s]|_", " ", clip["text"].lower()).split()
    spelled = [[place.get(letter) for letter in word.upper()] for word in words]
    if any(None in word for word in spelled):
        continue
    sound = np.fromfile(f"{folder}/{clip['id']}.raw", dtype="<i2").astype(np.float32) / 32768
    with torch.inference_mode():
        chances, _ = model(torch.from_numpy(sound)[None])
        chances = torch.log_softmax(chances, dim=-1)
    tokens = []
    for word in spelled:
        tokens += word + [place["|"]]
    path, scores = torchaudio.functional.forced_align(chances, torch.tensor([tokens[:-1]]), blank=0)
    spans = torchaudio.functional.merge_tokens(path[0], scores[0])
    second = len(sound) / chances.shape[1] / 16000
    at, times = 0, []
    for word, letters in zip(words, spelled):
        own = spans[at : at + len(letters)]
        times.append([word, round(own[0].start * second, 3), round(own[-1].end * second, 3)])
        at += len(letters) + 1
    out[clip["id"]] = times
json.dump(out, open(f"{folder}/times.json", "w", encoding="utf-8"))
print(len(out), "clips with the seconds of their words")
