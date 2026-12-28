// A server in a process of its own, for the check of two servers on one folder:
//   node child-server.mjs <folder of projects>
// It says where it listens, and runs until it is killed.
import { serve } from "../http.js";
import { thisProcess } from "../lock.js";
import { makeRooms } from "./setup.mjs";

const rooms = makeRooms(process.argv[2], { owner: thisProcess });
const web = await serve(rooms);
console.log(web.url);
