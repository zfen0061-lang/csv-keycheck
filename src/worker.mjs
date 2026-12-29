import {createSession} from './session.mjs';

const handle = createSession();
self.onmessage = event => {
  const {id} = event.data;
  try {
    const result = handle(event.data);
    self.postMessage({id, result}, result.bytes ? [result.bytes.buffer] : []);
  } catch (err) {
    const {code, line, row, column, sheet} = err ?? {};
    self.postMessage({id, error:{code:code || 'UNKNOWN', line, row, column, sheet}});
  }
};
