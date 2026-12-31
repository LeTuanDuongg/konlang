// The entry VS Code calls for --extensionTestsPath; writes the outcome where e2e.js reads it.
const fs = require('fs');

module.exports = {
  run() {
    return require('./e2e_runner').run().then(
      () => fs.writeFileSync(process.env.KON_E2E_RESULT, 'passed\n'),
      error => {
        fs.writeFileSync(process.env.KON_E2E_RESULT, 'failed\n' + (error && error.stack || error) + '\n');
        throw error;
      });
  },
};
