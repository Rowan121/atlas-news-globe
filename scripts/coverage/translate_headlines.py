"""Publish English renderings separately so translation never delays the news edition."""

import argparse
import json
import re
from pathlib import Path

import ctranslate2
import fasttext
import sentencepiece
from py3langid.langid import LanguageIdentifier, MODEL_FILE

from gdelt import atomic_write


def comparable(text):
    return "".join(c for c in text.casefold() if c.isalnum())


def refresh(snapshot, model, output, threads):
    stories = snapshot["stories"]
    # Translate the story cards first, then the linked articles. Exact originals
    # are stable across editions even when a story's representative headline changes.
    titles = dict.fromkeys([s["title"] for s in stories] +
                           [a["title"] for s in stories for a in s["articles"]])
    previous = json.loads(output.read_text()) if output.exists() else {}
    english = {}
    language_model = fasttext.load_model(str(model / "lid.176.ftz"))
    detector = LanguageIdentifier.from_model_file(MODEL_FILE, norm_probs=True)

    def language(text):
        labels, scores = language_model.predict(" ".join(text.splitlines()))
        guess = labels[0].removeprefix("__label__")
        if scores[0] >= 0.60:
            return guess
        other, confidence = detector.classify(text)
        if confidence >= 0.85 or (guess == other and scores[0] >= 0.18):
            return other
        return None

    vocab = json.loads((model / "shared_vocabulary.json").read_text())
    languages = {word[2:-2] for word in vocab if re.fullmatch(r"__[a-z]+__", word)}
    pending = []
    for title in titles:
        if not title.strip():
            continue
        lang = language(title)
        if lang and lang != "en" and lang in languages:
            if title in previous:
                english[title] = previous[title]
            else:
                pending.append((title, lang))

    def publish():
        atomic_write(output, json.dumps(english, ensure_ascii=False, separators=(",", ":")).encode())

    if pending:
        tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(model / "sentencepiece.bpe.model"))
        translator = ctranslate2.Translator(str(model), device="cpu", compute_type="int8", intra_threads=threads)
        for start in range(0, len(pending), 8):
            batch = pending[start:start + 8]
            tokens = [[f"__{lang}__", *tokenizer.encode(title, out_type=str), "</s>"] for title, lang in batch]
            results = translator.translate_batch(tokens, target_prefix=[["__en__"] for _ in tokens],
                                                 beam_size=2, max_decoding_length=140, no_repeat_ngram_size=3)
            for (original, _), result in zip(batch, results):
                hypothesis = result.hypotheses[0]
                if not hypothesis or hypothesis[0] != "__en__" or len(hypothesis) >= 140:
                    continue
                translated = tokenizer.decode(hypothesis[1:]).strip()
                if translated and comparable(original) != comparable(translated):
                    if language(translated) == "en":
                        english[original] = translated
            if start % 64 == 0:
                publish()
    publish()
    print(f"Published English translations for {len(english)} distinct headlines.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--threads", type=int, default=1)
    args = parser.parse_args()
    refresh(json.loads(args.input.read_text()), args.model, args.output, args.threads)
