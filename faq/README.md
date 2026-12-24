# FAQ — questions answered with a real screen recording

One folder per question, named after the question as a slug:

```
faq/videos/<question-slug>/
  question.md      the question + the written answer (Indonesian — shop staff read this)
  youtube.md       optional: title / description / tags, if the video is published
  tutorial.webm    GITIGNORED — the screen recording, from `make faq-video`
  marks.json       GITIGNORED — moments the recorder noted (thumbnail + poster frames)
  thumbnail.jpg    GITIGNORED — 1280x720 upload thumbnail, from faq/tools/make_thumbnail.py

faq/assets/music/   the looping bed every video is scored with (generated — see its README)
faq/tools/          make_music.py (the bed), make_thumbnail.py (upload thumbnails),
                    make_manual_video.py (the user manual's copy of each video)
```

**The renders are not committed.** `tutorial.webm` and `thumbnail.jpg` are
gitignored: each is a multi-megabyte binary that changes wholesale on every
re-record, which is the worst possible shape for git history, and both are
reproducible from what *is* committed — the recorder in
[`frontend_v2/tests/faq/`](../frontend_v2/tests/faq/) and the `Variant` in
[`make_thumbnail.py`](tools/make_thumbnail.py). Regenerate either with:

```sh
make faq-video q=<slug>                        # -> tutorial.webm
python faq/tools/make_thumbnail.py <slug>      # -> thumbnail.jpg
```

So a fresh clone has the answers and the means to rebuild every video, but none
of the renders. The published copies live on YouTube; the local ones are build
output. The music bed is the one generated asset that stays tracked — it is
small, shared by every video, and changes only when someone edits the
generator.

## In the user manual

Each video also plays in the manual page section it answers (`<Video name="<slug>"
title="..." />` in `user_manual/src/pages/*.mdx`; see [docs/manual.md](../docs/manual.md)).
The manual does not ship `tutorial.webm` (a 720p VP8 capture, 5-15 MB): it ships a
compact VP9 copy at the same frame size plus a poster frame, **committed** like the
manual's screenshots, because the manual is embedded in `justmart.exe`:

```sh
python faq/tools/make_manual_video.py --all   # -> user_manual/public/videos/<slug>.{webm,webp}
```

The manual's build fails when a page plays a video that has no copy, and
`user_manual/src/videos.test.ts` (MAN-16) pins which page plays which video and the
size budget (4 MB each).

## Publishing

`youtube.md` and `thumbnail.jpg` only exist for questions actually uploaded
somewhere. Both are generated or written per question — the thumbnail comes from
a frame of that question's own video:

```sh
python faq/tools/make_thumbnail.py <slug>              # -> faq/videos/<slug>/thumbnail.jpg
python faq/tools/make_thumbnail.py <slug> --variant c  # alternate design
```

Two constraints worth knowing before designing one. A thumbnail is read at about
**168 px wide**, so the hero line is two short words and the screenshot is
cropped to a single element — a whole app screenshot scaled down is a grey
smear. And the thumbnail text must not repeat the title: the title asks, the
thumbnail answers.

## Why the video is a recording, not a mockup

`tutorial.webm` is captured by driving the actual running app with Playwright —
same UI, same backend, same rules. Nothing in it is drawn or re-created, so a
video cannot quietly disagree with the product. When the UI changes, you
re-record instead of redrawing, and if the flow no longer works the recorder
fails loudly rather than shipping a lie.

## Where the recorders live

In [`frontend_v2/tests/faq/`](../frontend_v2/tests/faq/), one `<question-slug>.rec.ts`
per question, sharing [`_recorder.ts`](../frontend_v2/tests/faq/_recorder.ts), run by
[`frontend_v2/playwright.faq.config.ts`](../frontend_v2/playwright.faq.config.ts).
They record frontend_v2, the screens every shop runs since v2.0.0.

They sit under `frontend_v2/` only because that is where `node_modules` resolves
from — a recorder in `faq/` could not `import { test } from "@playwright/test"`.
The artifact they produce is what lives here.

**They are not tests.** They assert nothing and run for minutes. They are named
`*.rec.ts`, so neither vitest (`src/**/*.test.ts`) nor any test config picks them up.

The old screens' recorders (`frontend/tests/faq/*.spec.ts`, `make faq-video-lama`)
remain for five questions that have no folder here yet; port one to frontend_v2
before giving it a folder.

## Re-recording

One command, from nothing running, no password needed:

```sh
make faq-video                        # every question
make faq-video q=can-an-order         # just the ones matching a slug substring
python faq/tools/make_manual_video.py --all   # then refresh the manual's copies
```

It builds frontend_v2 and `bin/justdev`, then the config's `webServer` runs
**`justdev faq-shop`**: a throwaway retail shop ("Toko Sinar Jaya", a small demo
catalog with stock and a few weeks of sales) seeded fresh into `.faq-shop/` on every
run and served with frontend_v2 on 127.0.0.1:18190. It never touches the dev
database or `config.yaml`. The recorders sign in over the API as the shop's owner
(no password typed on camera), seed what their scenario needs over the Connect API
off camera, and overwrite `faq/videos/<slug>/tutorial.webm` in place. Set
`FAQ_REUSE=1` to record against a faq-shop you started yourself
(`bin/justdev faq-shop --home .faq-shop --port 18190`).

The shop carries a **printer sink**: a TCP listener standing in for the receipt
printer, so "Printer termal" really prints ("N label dikirim ke printer") with no
hardware. Its staff have camera names (Budi, Rina, Dewi, Sari) instead of dev logins.

**Recording never opens a Cloudflare tunnel.** The faq-shop's config has no token
and its environment drops `JUSTMART_CLOUDFLARE_TUNNEL_TOKEN`, so Pengaturan ▸ Akses
jarak jauh reads "Mati", as on a fresh shop PC. A token typed on camera is saved but
never starts a tunnel: that needs a restart, and the shop is thrown away first.
(The `off` sentinel would put that panel into a "disabled by the environment" state
no shop owner ever sees, which is why it is not used here.)

**ffmpeg is needed for the music**, not for the capture. Without it on PATH a
recording still succeeds and is simply written silent, with a warning — a
missing tool must not throw away a take that took minutes. See
[assets/music/README.md](assets/music/README.md) for the bed itself.

> `make faq-video` handles this for you, but a plain `make run` does not: if
> `config.yaml` sets `cloudflare_tunnel_token` — or a token is saved in
> Settings ▸ Akses jarak jauh — it opens a public tunnel to your dev machine for
> as long as it serves.

## Adding a question

**Use the `/faq-video` skill** ([.claude/skills/faq-video/SKILL.md](../.claude/skills/faq-video/SKILL.md)) —
it drives the whole sequence and carries the traps that have already cost a
cycle each. The steps it follows, for when you are doing it by hand:

1. `faq/videos/<slug>/question.md` — the question and the written answer. The
   text has to stand on its own; the video is the demonstration, not the source
   of truth.
2. `frontend_v2/tests/faq/<slug>.rec.ts` — copy an existing recorder. Seed the
   scenario over the Connect API (`rpc`, never on camera), open with `opening`
   (title card before the first paint, no white flash), then narrate with the
   `_recorder` helpers: `say` for a caption, `spotlight` to ring what you are
   talking about, `click`/`type`/`paste` to move the synthetic cursor, and
   `stage.mark(name)` at the moments a thumbnail or the manual's poster should
   show. `save()` scores it and writes `tutorial.webm` + `marks.json`.
3. Record it and watch it once end to end.
4. Play it in the manual: a `<Video>` in the page section it answers, then
   `make_manual_video.py <slug>` (see "In the user manual").

**Show the boundary, not just the happy path.** Most of these questions are
really about when something is *not* allowed — that half is what stops someone
filing a bug when the button they saw in the video isn't there.

## Questions

| Question | Rekam ulang | Di panduan |
|---|---|---|
| [Pesanan yang sudah selesai, bisa dibatalkan?](videos/can-an-order-be-cancelled/question.md) | `make faq-video q=can-an-order-be-cancelled` | Riwayat pesanan › Refund |
| [Bagaimana cara mengisi token tunnel Cloudflare?](videos/how-do-i-add-a-cloudflare-tunnel-token/question.md) | `make faq-video q=how-do-i-add-a-cloudflare-tunnel-token` | Pengaturan › Akses jarak jauh |
| [Bagaimana memasukkan stok yang sudah ada di toko?](videos/how-do-i-enter-existing-stock/question.md) | `make faq-video q=how-do-i-enter-existing-stock` | Batch › Mengimpor stok awal dari file |
| [Bagaimana cara mencetak label barcode produk?](videos/how-do-i-print-a-product-barcode-label/question.md) | `make faq-video q=how-do-i-print-a-product-barcode-label` | Produk › Mencetak label barcode |
