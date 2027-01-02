# encode: the pictures of a page, encoded by the graphics card

A browser often has no encoder of the graphics card for a page: then it makes H.264 with the processor. Here the page sends its finished pictures to a server on the same computer, an FFmpeg there encodes them with the card, and the coded pictures come back. The page makes the file, as before.

Two parts that know nothing of the editor around them:

| file | holds |
|---|---|
| `web/encode/encode.js` | `openEncoder`: the page's part |
| `web/encode/nv12.js` | `Nv12`: a canvas as the bytes an encoder takes, worked out on the card |
| `server/encode/encode.js` | `Encodes`, which starts FFmpeg, and `encodesHandler`, which lets pages in |
| `server/encode/socket.js` | `listen`: a WebSocket that takes many bytes, with nothing but Node |

## The page

```js
const encoder = await openEncoder({ address: "/encode", device, width, height, fps, bitrate, signal, coded });
if (!encoder) …; // nobody encodes with a card here: do it as ever
try {
	for (…) await encoder.add(canvas); // or a VideoFrame. It may be drawn on again at once
	await encoder.end();
} finally {
	await encoder.close();
}
```

`device` is the `GPUDevice` that drew the canvas. `coded({ bytes, isKey, index, config })` gets every picture in order, as H.264 in Annex B; the first one brings `config`, which a `VideoDecoder` or a writer of files takes. No picture leans on a later one, so the times are `index / fps`, and every two seconds one can be shown alone. A promise it answers is waited for. `encoder.by` is the name of the encoder.

`openEncoder` answers `null` when there is no server, no FFmpeg, no card or no room, when the card reads canvases wrong, and when the browser has an encoder of a card of its own; the console says which. Later a failure of the encoder is an `EncoderError`: the pictures are all right, so **begin again with the browser's encoder**. Any other error is the one that `coded` or `signal` gave.

`web/sources/export.js` is the example.

## The server

```js
const encodes = new Encodes({ card: cardHere, ffmpeg: () => "ffmpeg" });
const upgrade = encodesHandler(encodes, { prefix: "/encode", may: (request) => isOurOwnPage(request), say: console.log });
server.on("upgrade", (request, socket) => upgrade(request, socket) || …);
await encodes.close();
```

`card({ tell })` answers `"h264_nvenc"`, `"h264_qsv"`, `"h264_amf"` or `null` (`cardHere` in `server/small.js` tries each, and `tell` hears why one does not work: an FFmpeg that is newer than the driver of the card is refused by it, for one). Why none works goes to `say`. It is asked once; an encoder that failed before its first picture is not asked for ten minutes. **`may` has to refuse other sites and other computers.** Two films at once, sides from 160 to 4096 pixels.

Nothing is written to the disk. An FFmpeg lives as long as the connection of its page, and one that answers nothing for 30 seconds is ended.

## Between them

A WebSocket, `GET /encode?width=&height=&fps=&bitrate=`.

| who | says |
|---|---|
| server | `{"by":"h264_nvenc"}`, or `{"why":"…"}` and it ends |
| page | the pictures as NV12, one after the other: `width * height * 3 / 2` bytes each, Rec. 709 from 16 to 235 |
| server | `{"took":7}` when so many went into FFmpeg. The page has three on their way at most; one that sends eight more than were taken is cut off |
| server | a coded picture: a byte, 1 when it can be shown alone, and its H.264 |
| page | `end` after the last one |
| server | `{"end":480}`, how many came back, or `{"why":"…"}` at any time; then it ends |

The file says of its colours what the browser's own encoder says of a canvas: Rec. 709, narrow range, the curve of sRGB.

## What it costs

A picture of 1440x2560 is 5.5 MB. Measured on 4 threads of a 2.6 GHz server processor with Chrome 159 on Linux, in milliseconds of processor time for one picture:

| | |
|---|---|
| the browser encodes (H.264 by OpenH264) | 48 |
| this way, without FFmpeg and the card: page 5, network process of the browser 5, server 6.5 | 17 |
| a `POST` for each picture in its place | 20 |
| a `POST` for each quarter of one | 27 |

So about a third of what it saves is spent on the way, which lets 600 MB a second through: 110 such pictures. The server keeps three pictures in memory at most. A page can't write a file that another program reads meanwhile without the person choosing it, and one light encoding in the browser would cost most of what the full one does.

Not measured yet on a real card. `node blood/check/encode/measure.mjs` measures both ways on a computer with one. `node blood/check/encode/run.mjs` checks the film and every failure, `blood/check/encode/card.mjs` stands in for the card.
