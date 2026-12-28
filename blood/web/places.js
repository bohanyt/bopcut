// A worker: where recordings of one moment belong beside each other (sound/align.js). For hours of sound it takes seconds.
import { placesOf } from "./sound/align.js";

self.onmessage = ({ data }) => self.postMessage(placesOf(data));
