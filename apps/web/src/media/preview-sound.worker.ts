import { serveSound, type SoundAsk } from "./preview-sound-server";

const answer = serveSound((message, transfer = []) => self.postMessage(message, { transfer }));
self.onmessage = ({ data }: MessageEvent<SoundAsk>) => answer(data);
