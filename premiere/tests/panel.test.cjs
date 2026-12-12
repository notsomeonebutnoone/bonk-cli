const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const source = fs.readFileSync(path.join(__dirname, '../panel/panel.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(options = {}) {
  class Element {
    constructor() { this.children = []; this.value = ''; this.textContent = ''; this.events = {}; this.tagName = 'DIV'; }
    appendChild(child) { this.children.push(child); this.firstChild = this.children[0]; }
    addEventListener(name, fn) { this.events[name] = fn; }
    setAttribute() {}
    removeAttribute() {}
    focus() { if (this.onfocus) this.onfocus(); }
  }
  const elements = {};
  const el = id => elements[id] || (elements[id] = new Element());
  const document = {getElementById: el, createElement: () => new Element(), addEventListener() {},
    documentElement: {style: {setProperty() {}}}};
  const procs = [], imports = [];
  let rejectImport = false;
  const spawn = (executable, args) => {
    const proc = new EventEmitter();
    proc.executable = executable; proc.args = args;
    proc.stdout = new EventEmitter(); proc.stdout.setEncoding = () => {};
    proc.stderr = new EventEmitter(); proc.stdin = new EventEmitter(); proc.sent = [];
    proc.stdin.write = text => proc.sent.push(text === 'cancel\n' ? 'cancel' : JSON.parse(text));
    proc.stdin.end = () => {};
    procs.push(proc); return proc;
  };
  const config = options.config || {node: '/node', worker: '/worker', cwd: '/project'};
  const assets = {logo: ['BONK'], themes: {dark: {accent: '#22D3EE'}, light: {}, purple: {}}};
  const files = options.files || {};
  const chmods = [];
  const fakeFs = {
    readFileSync(file) {
      if (file.endsWith('config.json')) return JSON.stringify(config);
      if (file.endsWith('assets.json')) return JSON.stringify(assets);
      if (files[file]) return files[file];
      throw new Error('Missing file');
    },
    mkdirSync() {}, writeFileSync(file, content) { files[file] = content; },
    renameSync(from, to) { files[to] = files[from]; delete files[from]; },
    chmodSync(file) { chmods.push(file); }, existsSync(file) { return Boolean(files[file]); },
    unlinkSync(file) { delete files[file]; },
  };
  const requireNode = name => ({path, fs: fakeFs, crypto: require('node:crypto'), os: {homedir: () => '/user'},
    child_process: {spawn}}[name]);
  const cep = {getSystemPath: () => '/panel', evalScript(script, callback) {
    if (script.startsWith('BonkHost.target')) callback(JSON.stringify({projectPath: '/edit.prproj', binId: 'bin', binName: 'Footage'}));
    else if (script.startsWith('BonkHost.importMedia')) {
      imports.push(script);
      callback(JSON.stringify(rejectImport ? {error: 'Project changed'} : {ok: true}));
    } else callback(JSON.stringify({path: null}));
  }};
  vm.runInNewContext(source, {document, window: {__adobe_cep__: cep, addEventListener() {}},
    cep_node: {require: requireNode, process: {env: {PATH: '/bin'}, platform: options.platform || 'win32', arch: options.arch || 'x64'}}, localStorage: {getItem() {}, setItem() {}}, URL, console});
  const emit = event => procs.at(-1).stdout.emit('data', JSON.stringify(event) + '\n');
  emit({type: 'ready', history: [], outDir: '/downloads'});
  return {el, emit, procs, imports, chmods, files, rejectImports: value => { rejectImport = value; }};
}
test('panel starts the download straight away and imports completed files', async () => {
  const f = fixture(); await tick();
  f.el('url').value = 'https://example.com/clip';
  await f.el('bonk').onclick();
  assert.equal(f.procs[0].sent.length, 1);
  assert.equal(f.procs[0].sent[0].action, 'start');
  assert.equal(f.procs[0].sent[0].outDir, '/downloads');
  f.emit({type: 'phase', phase: 'downloading', outDir: '/downloads'});
  f.emit({type: 'clip', current: 0, total: 1, title: 'Clip'});
  assert.equal(f.el('clip-title').textContent, 'Clip');
  f.emit({type: 'file', filepath: '/downloads/clip.mp4'});
  f.emit({type: 'done', count: 1, history: []});
  await tick();
  assert.equal(f.procs[0].sent.length, 1);
  assert.equal(f.imports.length, 1);
  assert.equal(f.el('result-title').textContent, '✓ bonked');
});
test('multiple links start at once into a dated folder and show batch progress', async () => {
  const f = fixture(); await tick();
  f.el('url').value = 'https://example.com/one\nhttps://example.com/two\n';
  await f.el('bonk').onclick();
  assert.equal(f.procs[0].sent.length, 1);
  assert.equal(f.procs[0].sent[0].action, 'start');
  assert.match(f.procs[0].sent[0].batchName, /^bonk-\d{4}-\d{2}-\d{2}T/);
  assert.equal(f.procs[0].sent[0].urls, 'https://example.com/one https://example.com/two');
  f.emit({type: 'phase', phase: 'downloading'});
  f.emit({type: 'clip', current: 1, total: 2, title: 'Two', label: '1/2 ready · 1 downloading'});
  assert.equal(f.el('clip-title').textContent, '1/2 ready · 1 downloading');
  f.emit({type: 'file', filepath: '/downloads/batch/one.mp4'});
  await tick();
  assert.equal(f.imports.length, 1, 'finished files import while the rest download');
});
test('failed imports retain all pending files and retry without downloading again', async () => {
  const f = fixture(); await tick();
  f.el('url').value = 'https://example.com/clip'; await f.el('bonk').onclick();
  f.rejectImports(true);
  f.emit({type: 'file', filepath: '/downloads/one.mp4'});
  f.emit({type: 'file', filepath: '/downloads/two.mp4'});
  f.emit({type: 'done', count: 2, history: []}); await tick();
  assert.equal(f.el('retry').hidden, false);
  assert.equal(f.imports.length, 1);
  f.rejectImports(false); await f.el('retry').onclick();
  assert.equal(f.imports.length, 3);
  assert.equal(f.el('retry').hidden, true);
  assert.equal(f.procs.length, 1);
});
test('packaged macOS panel copies verified Node into a writable cache instead of changing the signed install', async () => {
  const binary = Buffer.from('test runtime');
  const hash = require('node:crypto').createHash('sha256').update(binary).digest('hex');
  const source = path.join('/panel', 'runtime', 'node-darwin-arm64');
  const f = fixture({platform: 'darwin', arch: 'arm64', files: {[source]: binary},
    config: {packaged: true, runtimes: {'darwin-arm64': 'runtime/node-darwin-arm64'}, runtimeHashes: {'darwin-arm64': hash}}});
  await tick();
  const expected = path.join('/user', '.bonk', 'node', hash, 'node');
  assert.equal(f.procs[0].executable, expected);
  assert.deepEqual(f.files[expected], binary);
  assert.deepEqual(f.chmods, [expected]);
  assert.equal(f.procs[0].args[0], path.join('/panel', 'worker', 'premiere-worker.js'));
});
