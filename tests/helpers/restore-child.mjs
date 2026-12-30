import { createReplayStore } from '../../server/core.mjs';

const request = JSON.parse(process.env.AGENT_REPLAY_TEST_RESTORE_ARGS);
const store = await createReplayStore({
  workspace: process.env.AGENT_REPLAY_WORKSPACE,
  dataDir: process.env.AGENT_REPLAY_DATA_DIR,
  key: process.env.AGENT_REPLAY_KEY,
});
await store.init();
process.send({ type: 'ready' });
const restored = await store.restore(request);
process.send({ type: 'result', restored });
if (typeof store.close === 'function') await store.close();
