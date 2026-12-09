const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs/promises');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { usernameKey, validAge, summarize } = require('./shared/participants.cjs');

async function main() {
  assert.equal(usernameKey('  ANNA '), usernameKey('anna'));
  assert.equal(validAge(''), null);
  assert.equal(validAge('12.5'), null);
  assert.equal(validAge('18'), 18);
  assert.equal(summarize([]).standardDeviation, null);
  assert.equal(summarize([{ reactionTimeMs: 200 }]).standardDeviation, null);
  const stats = summarize([200, 300, 400].map(reactionTimeMs => ({ reactionTimeMs })));
  assert.deepEqual(stats, { count: 3, mean: 300, standardDeviation: 100 });
  const temp = await fs.mkdtemp(path.join(__dirname, '.storage-check-'));
  const handlers = {};
  const sender = { setWindowOpenHandler() {}, on() {} };
  class Window {
    constructor() { this.webContents = sender; }
    loadFile() {} getBounds() { return {}; }
  }
  const electron = {
    app: { getPath: () => temp, whenReady: () => ({ then: fn => fn() }), on() {} },
    BrowserWindow: Window, ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, screen: {},
  };
  const source = await fs.readFile(path.join(__dirname, 'electron/main.cjs'), 'utf8');
  vm.compileFunction(source, ['require', '__dirname', 'process'])(
    name => name === 'electron' ? electron : name === '../shared/participants.cjs' ? require('./shared/participants.cjs') : require(name),
    path.join(__dirname, 'electron'), process,
  );
  const file = path.join(temp, 'Reaktionszeit-App/Ergebnisse.xlsx');
  await fs.mkdir(path.dirname(file));
  const legacy = new ExcelJS.Workbook();
  const sheet = legacy.addWorksheet('Ergebnisse');
  sheet.addRow(['Durchgangs-ID', 'Teilnehmer-ID', 'Name', 'Testart', 'Reaktionszeit (ms)', 'Datum und Uhrzeit']);
  sheet.addRow(['old-run', 'old-id', 'Anna', 'Visuell', 250, '2026-01-01']);
  sheet.getRow(1).getCell(14).value = 'Zeitmesshinweis';
  sheet.getRow(2).getCell(14).value = 'Softwarezeit; nicht extern kalibriert';
  await legacy.xlsx.writeFile(file);
  const event = { sender };
  const save = r => handlers['results:save'](event, r);
  const record = { runId: 'new-run', participantName: 'Anna', age: 18, isNewParticipant: false, testType: 'Visuell', reactionTimeMs: 300, timestamp: '2026-12-03', device: {} };
  try {
    await assert.rejects(save({ ...record, runId: 'duplicate', participantName: ' ANNA ', isNewParticipant: true }), /existiert bereits/);
    await assert.rejects(save({ ...record, age: '' }), /Alter/);
    await save(record);
    await save(record); // A retry must not duplicate the run.
    const loaded = await handlers['results:load'](event);
    assert.equal(loaded.records.length, 2);
    assert(loaded.records.every(r => r.age === 18 && r.participantName === 'Anna' && !('participantId' in r)));
    await fs.access(file + '.vor-benutzernamen.bak');
    await save({ ...record, runId: 'bob', participantName: 'Bob', age: 22, isNewParticipant: true });
    const final = new ExcelJS.Workbook(); await final.xlsx.readFile(file);
    assert.equal(final.getWorksheet('Ergebnisse').getRow(1).getCell(2).value, 'Alter');
    assert.equal(final.getWorksheet('Ergebnisse').columnCount, 13);
    assert(!final.getWorksheet('Ergebnisse').getRow(1).values.includes('Zeitmesshinweis'));
    await fs.access(file + '.vor-hinweis-entfernung.bak');
    console.log('Passed: username and age validation, sample standard deviation, legacy migration and backup, duplicate rejection, retry deduplication, new user persistence.');
  } finally {
    // Delete only the temporary directory created by this check.
    assert(path.dirname(temp) === __dirname && path.basename(temp).startsWith('.storage-check-'));
    await fs.rm(temp, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
