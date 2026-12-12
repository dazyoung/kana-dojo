// Loaded with `node -r` by server/test/link.test.js: the server in this process acts as if it ran a newer
// progress format than this checkout (merge.js FORMAT + 1), to test what a linked copy does about it.
'use strict';
const M = require('../../../js/merge');

M.FORMAT += 1;
