// What FFmpeg and ffprobe are told before they read a file that came from somebody else. FFmpeg goes by what is in a file
// and not by its name: one called "film.mp4" can be a list that names other files of this computer, or addresses, and
// FFmpeg would read those in its place. So only kinds that hold their own pictures and sounds are read, and only files.

const KINDS = [
	// Videos and sounds
	"mov", "matroska", "avi", "mpegts", "mpeg", "mpegvideo", "ogg", "asf", "asf_o", "flv", "live_flv", "mxf", "nut", "rm", "dv", "ivf", "gxf", "dhav", "wtv", "swf", "yuv4mpegpipe",
	"h261", "h263", "h264", "hevc", "vvc", "m4v", "obu", "av1", "vc1", "mjpeg", "cavsvideo", "dirac", "dnxhd",
	"mp3", "aac", "wav", "w64", "aiff", "flac", "caf", "ac3", "eac3", "dts", "dtshd", "truehd", "mlp", "amr", "ape", "au", "tta", "wv", "tak", "mpc", "mpc8", "dsf", "iff", "voc", "gsm", "loas", "oma", "xwma",
	// Pictures
	"image2", "image2pipe", "gif", "apng", "webp", "webp_anim", "jpegxl_anim",
	...["bmp", "dds", "dpx", "exr", "gif", "hdr", "j2k", "jpeg", "jpegls", "jpegxl", "pam", "pbm", "pcx", "pfm", "pgm", "pgmyuv", "png", "ppm", "psd", "qoi", "sgi", "sunrast", "svg", "tiff", "webp", "xbm", "xpm", "xwd"].map((name) => `${name}_pipe`),
];
const kinds = (more) => ["-format_whitelist", [...KINDS, ...more].join()];

/** These stand before the `-i` of a file, and before the path for ffprobe. */
export const ONLY_MEDIA = ["-protocol_whitelist", "file,pipe", ...kinds([])];
/** The same for a list of pieces that the server wrote itself (live.js). */
export const OWN_LIST = ["-protocol_whitelist", "file,crypto,data", "-allowed_extensions", "ALL", ...kinds(["hls"])];
