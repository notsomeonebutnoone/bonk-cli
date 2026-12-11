const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../panel/host.jsx'), 'utf8');

function setup() {
  function bin(id, name, children = []) {
    children.numItems = children.length;
    return {nodeId: id, name, type: 2, children};
  }
  const selected = bin('nested', 'Interview "A"\\B\n素材');
  const root = bin('root', 'Project', [bin('parent', 'Parent', [selected])]);
  const calls = [];
  const project = {path: '/work/edit.prproj', rootItem: root, getInsertionBin: () => selected,
    importFiles(files, suppress, target, stills) {
      calls.push({files: Array.from(files), suppress, target, stills});
      target.children.push({type: 1, getMediaPath: () => files[0]});
      target.children.numItems = target.children.length;
    }};
  const context = vm.createContext({JSON: undefined, app: {project}, ProjectItemType: {BIN: 2},
    File: function (name) { this.fsName = name; this.exists = true; this.parent = {fsName: '/work'}; },
    Folder: {selectDialog: () => null}});
  vm.runInContext(source, context);
  function importMedia(overrides = {}) {
    const args = {projectPath: project.path, binId: selected.nodeId, filepath: '/work/Bonk Media/a "quoted" 素材.mp4', ...overrides};
    return JSON.parse(context.BonkHost.importMedia(...Object.values(args).map(encodeURIComponent)));
  }
  return {context, project, selected, calls, importMedia};
}

test('captures the selected nested bin and handles special characters without host JSON support', () => {
  const {context, selected} = setup();
  assert.deepEqual(JSON.parse(context.BonkHost.target()), {
    projectPath: '/work/edit.prproj', binId: 'nested', binName: selected.name, outDir: '/work/Bonk Media',
  });
  assert.deepEqual(JSON.parse(context.BonkHost.folder()), {path: null});
});
test('imports into captured bin and checks the imported media path', () => {
  const {importMedia, calls, selected} = setup();
  assert.deepEqual(importMedia(), {ok: true});
  assert.equal(calls[0].target, selected);
  assert.equal(calls[0].suppress, true);
  assert.equal(calls[0].stills, false);
  assert.match(calls[0].files[0], /素材/);
});
test('refuses switched projects, deleted bins, and unsaved projects', () => {
  const {importMedia, project, calls, context} = setup();
  assert.match(importMedia({projectPath: '/other.prproj'}).error, /active project changed/);
  assert.match(importMedia({binId: 'missing'}).error, /no longer exists/);
  project.path = '';
  assert.match(JSON.parse(context.BonkHost.target()).error, /save/);
  assert.equal(calls.length, 0);
});
test('does not report success when Premiere silently rejects an import', () => {
  const {importMedia, project} = setup();
  project.importFiles = () => false;
  assert.match(importMedia().error, /did not import/);
});
