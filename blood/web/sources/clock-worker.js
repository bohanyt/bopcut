// The worker of `clock.js`: says a number again after so many milliseconds.
onmessage = ({ data: [id, ms] }) => setTimeout(() => postMessage(id), ms);
