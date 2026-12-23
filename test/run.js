/**
 * In-process test entry: imports every suite so `node test/run.js` works even
 * where the test runner cannot spawn child processes (restricted sandboxes).
 */

import './config.test.js';
import './wiki-client.test.js';
import './render.test.js';
import './convert-legacy-wiki.test.js';
import './skills.test.js';
import './tools.test.js';
import './client-wiring.test.js';
import './article-guidelines-wiring.test.js';
import './settings-ui.test.js';
import './client-render.test.js';
