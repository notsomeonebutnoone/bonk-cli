(function () {
  'use strict';
  var el = function (id) { return document.getElementById(id); };
  var phase = 'input', worker = null, ready = false, target = null, destination = null;
  var outDir = '', batch = false, playlist = false, items = [], highlight = 0, history = [], historyIndex = 0;
  var pending = [], saved = [], importQueue = Promise.resolve(), importError = '', cancelling = false;
  var config, spawn, path, assets, theme = 'dark';
  function status(text) { el('status').textContent = text; }
  function host(method, args) {
    return new Promise(function (resolve, reject) {
      window.__adobe_cep__.evalScript('BonkHost.' + method + '(' + (args || []).map(function (value) {
        return JSON.stringify(encodeURIComponent(value));
      }).join(',') + ')', function (raw) {
        try { var result = JSON.parse(raw); if (result.error) throw new Error(result.error); resolve(result); }
        catch (error) { reject(new Error('Premiere: ' + error.message)); }
      });
    });
  }
  function active() { return ['probing', 'downloading', 'importing', 'cancelling'].indexOf(phase) !== -1; }
  function screen(next) {
    phase = next;
    ['input', 'batch', 'pick', 'progress', 'result'].forEach(function (name) {
      var visible = name === next || name === 'pick' && ['playlist', 'choices'].indexOf(next) !== -1 || name === 'progress' && active();
      el(name + '-screen').hidden = !visible;
    });
    el('back').hidden = next === 'input' || next === 'result';
    el('back').textContent = active() ? 'esc  abort' : 'esc  back';
    el('browse').disabled = active() || batch && next !== 'input';
    el('location-hint').disabled = el('browse').disabled;
    el('refresh').disabled = active();
    el('bonk').disabled = !ready;
    el('enter-label').textContent = next === 'result' ? 'hit another' : next === 'batch' ? 'use folder' : 'bonk';
  }
  function send(request) {
    if (!worker || !ready) { status('Bonk is starting…'); return false; }
    worker.stdin.write(JSON.stringify(request) + '\n'); return true;
  }
  async function refresh() {
    target = null;
    target = await host('target');
    el('target').textContent = target.binName;
  }
  function resizeInput() {
    el('url').rows = Math.min(6, Math.max(2, el('url').value.split('\n').length));
  }
  function applyTheme() {
    var palette = assets.themes[theme];
    Object.keys(palette).forEach(function (key) {
      if (typeof palette[key] === 'string') document.documentElement.style.setProperty('--' + key, palette[key]);
    });
    document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
    el('skin').textContent = 'skin:' + theme;
    try { localStorage.setItem('bonk-theme', theme); } catch (_) {}
  }
  function cycleTheme() { theme = ['dark', 'light', 'purple'][(['dark', 'light', 'purple'].indexOf(theme) + 1) % 3]; applyTheme(); }
  function duration(seconds) { return seconds ? Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0') : ''; }
  function bytes(value) {
    var units = ['B', 'KB', 'MB', 'GB'], i = 0;
    while (value >= 1024 && i < 3) { value /= 1024; i++; }
    return value.toFixed(i ? 1 : 0) + ' ' + units[i];
  }
  function showItems(list) {
    items = list; highlight = 0; el('choices').textContent = '';
    list.forEach(function (item, index) {
      var button = document.createElement('button');
      button.className = 'choice';
      var marker = document.createElement('span'); marker.className = 'marker';
      var label = document.createElement('span'); label.textContent = item.label;
      button.appendChild(marker); button.appendChild(label);
      button.onclick = function () { highlight = index; pick(); };
      button.onfocus = function () { highlight = index; mark(); };
      el('choices').appendChild(button);
    });
    mark();
  }
  function mark() {
    Array.from(el('choices').children).forEach(function (button, index) {
      button.className = 'choice' + (highlight === index ? ' selected' : '');
      button.firstChild.textContent = highlight === index ? '◆' : '·';
      button.setAttribute('aria-pressed', String(highlight === index));
    });
  }
  function pick() {
    if (!items[highlight]) return;
    var action = phase === 'playlist' ? 'select' : 'download';
    var index = items[highlight].index;
    screen(action === 'select' ? 'probing' : 'downloading'); status('cracking knuckles…');
    send({action: action, index: index});
  }
  function queueImport(filepath) {
    pending.push(filepath); saved.push(filepath);
    importQueue = importQueue.then(async function () {
      if (importError) return;
      try {
        await host('importMedia', [destination.projectPath, destination.binId, filepath]);
        pending = pending.filter(function (file) { return file !== filepath; });
      } catch (error) { importError = error.message; }
    });
  }
  async function finish(message, failed) {
    screen('importing'); el('back').hidden = true; status('importing into Premiere…');
    await importQueue;
    screen('result');
    el('result-title').textContent = failed || importError ? '◆ needs a hand' : '✓ bonked';
    el('saved').textContent = saved.join('\n');
    el('retry').hidden = !pending.length;
    status([message, importError, pending.length ? pending.length + ' file(s) saved; retry import below.' : saved.length ? 'imported into ' + destination.binName : ''].filter(Boolean).join('\n'));
    stopWorker();
  }
  function onEvent(event) {
    if (event.type === 'ready') {
      ready = true; history = event.history; outDir = event.outDir; el('folder').textContent = outDir; el('bonk').disabled = false; return;
    }
    if (event.type === 'file') { queueImport(event.filepath); return; }
    if (cancelling) return;
    if (event.type === 'status') { status(event.message); el('progress').removeAttribute('value'); }
    if (event.type === 'phase') { screen(event.phase); if (event.outDir) el('folder').textContent = event.outDir; }
    if (event.type === 'folder') { outDir = event.outDir; el('folder').textContent = outDir; status('location saved'); }
    if (event.type === 'clipboard') { el('url').value = event.text.trim().split(/\s+/).join('\n') + '\n'; resizeInput(); el('url').focus(); }
    if (event.type === 'playlist') {
      playlist = true; screen('playlist'); status(''); el('pick-title').textContent = event.title;
      el('metadata').textContent = event.entries.length + ' clips · pick one or grab the whole playlist';
      showItems([{label: '▶ download all clips', index: -1}].concat(event.entries.map(function (entry, index) {
        return {index: index, label: (index + 1) + '. ' + entry.title + (entry.duration ? ' · ' + duration(entry.duration) : '')};
      })));
    }
    if (event.type === 'choices') {
      if (event.autoSelect === 0) {
        el('folder').textContent = event.outDir;
        screen('downloading'); status('selecting highest resolution and best audio…');
        send({action: 'download', index: 0});
        return;
      }
      screen('choices'); status(''); el('pick-title').textContent = event.title;
      el('metadata').textContent = [event.uploader, duration(event.duration), 'choose your quality'].filter(Boolean).join(' · ');
      el('folder').textContent = event.outDir;
      showItems(event.choices.map(function (choice, index) { return {index: index, label: (choice.kind === 'audio' ? '♪ ' : '▶ ') + choice.label}; }));
    }
    if (event.type === 'clip') { el('clip-title').textContent = (event.total > 1 ? event.current + '/' + event.total + ' · ' : '') + event.title; el('progress-meta').textContent = ''; }
    if (event.type === 'progress') {
      var percent = event.totalBytes ? Math.min(100, Math.round(event.downloadedBytes / event.totalBytes * 100)) : null;
      if (percent !== null) el('progress').value = percent; else el('progress').removeAttribute('value');
      status(percent === null ? 'downloading…' : 'downloading… ' + percent + '%');
      el('progress-meta').textContent = [event.totalParts > 1 ? 'part ' + (event.part + 1) + '/' + event.totalParts : '', bytes(event.downloadedBytes), event.speed ? bytes(event.speed) + '/s' : '', event.eta ? duration(event.eta) + ' left' : ''].filter(Boolean).join('  ');
    }
    if (event.type === 'done') { history = event.history; void finish(event.count + ' clip(s) ready.', false); }
    if (event.type === 'error') void finish(event.message, true);
  }
  function startWorker() {
    ready = false; el('bonk').disabled = true;
    var env = Object.assign({}, cep_node.process.env);
    var key = Object.keys(env).find(function (name) { return name.toLowerCase() === 'path'; }) || 'PATH';
    env[key] = path.dirname(config.node) + path.delimiter + (env[key] || '');
    if (config.runtimeManifest) env.BONK_RUNTIME_MANIFEST = config.runtimeManifest;
    var proc = spawn(config.node, [config.worker], {cwd: config.cwd, env: env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
    worker = proc;
    var buffer = '', stderr = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', function (chunk) {
      if (worker !== proc) return;
      buffer += chunk; var lines = buffer.split('\n'); buffer = lines.pop();
      lines.forEach(function (line) { if (line.trim()) { try { onEvent(JSON.parse(line)); } catch (error) { void finish(error.message, true); } } });
    });
    proc.stderr.on('data', function (chunk) { stderr = (stderr + chunk.toString()).slice(-3000); });
    proc.stdin.on('error', function () {});
    proc.on('error', function (error) { if (worker === proc) void finish(error.message, true); });
    proc.on('close', function () {
      if (worker !== proc) return;
      worker = null; ready = false;
      if (cancelling) { cancelling = false; void finish('cancelled · completed files are kept', false); }
      else if (phase !== 'result' && phase !== 'importing') void finish(stderr || 'Bonk stopped unexpectedly.', true);
    });
  }
  function stopWorker() {
    if (worker) { var proc = worker; worker = null; ready = false; proc.stdin.end('cancel\n'); }
  }
  async function begin() {
    if (!ready) return;
    var links = el('url').value.trim().split(/\s+/).filter(Boolean);
    if (!links.length || links.some(function (link) { try { return !/^https?:$/.test(new URL(link).protocol); } catch (_) { return true; } })) { status('enter full http:// or https:// links separated by spaces or newlines'); return; }
    try { if (!target) await refresh(); } catch (error) { status(error.message); return; }
    destination = Object.assign({}, target); batch = links.length > 1;
    if (batch && phase !== 'batch') {
      el('batch-name').value = 'bonk-' + new Date().toISOString().replace(/[:.]/g, '-'); screen('batch'); el('batch-name').focus(); return;
    }
    screen('probing'); status('cracking knuckles…');
    send({action: 'start', urls: links.join(' '), outDir: outDir, batchName: batch ? el('batch-name').value : undefined});
  }
  function reset(clear) {
    if (active()) return;
    if (pending.length) { status('Retry the saved files’ import first.'); return; }
    stopWorker(); batch = false; playlist = false; saved = []; importError = ''; importQueue = Promise.resolve(); historyIndex = 0;
    if (clear) el('url').value = '';
    resizeInput(); screen('input'); status(''); startWorker(); el('url').focus();
  }
  function back() {
    if (phase === 'importing' || phase === 'cancelling') return;
    if (active()) { cancelling = true; screen('cancelling'); status('cancelling…'); if (worker) worker.stdin.write('cancel\n'); return; }
    if (phase === 'choices' && playlist && !batch) { send({action: 'back'}); return; }
    reset(false);
  }
  async function browse() {
    if (el('browse').disabled || !ready) return;
    try { var result = await host('folder'); if (result.path) send({action: 'folder', path: result.path, updateSession: phase === 'choices' || phase === 'playlist'}); }
    catch (error) { status(error.message); }
  }
  el('bonk').onclick = begin; el('batch-submit').onclick = begin;
  el('refresh').onclick = function () { refresh().catch(function (error) { status(error.message); }); };
  el('theme').onclick = cycleTheme; el('browse').onclick = browse; el('location-hint').onclick = browse;
  el('back').onclick = back; el('home').onclick = function () { if (active()) back(); else reset(true); };
  el('again').onclick = function () { reset(true); };
  el('clipboard').onclick = function () { send({action: 'clipboard'}); };
  el('retry').onclick = async function () {
    screen('importing'); el('back').hidden = true;
    try {
      await refresh(); destination = Object.assign({}, target); importError = '';
      for (var file of pending.slice()) {
        await host('importMedia', [destination.projectPath, destination.binId, file]);
        pending = pending.filter(function (item) { return item !== file; });
      }
      await finish('imports complete', false);
    } catch (error) { importError = error.message; await finish('files remain on disk', true); }
  };
  function enter() {
    if (phase === 'input' || phase === 'batch') void begin();
    else if (phase === 'choices' || phase === 'playlist') pick();
    else if (phase === 'result') reset(true);
  }
  el('enter-hint').onclick = enter;
  el('url').oninput = resizeInput;
  el('url').addEventListener('paste', function (event) {
    var text = event.clipboardData.getData('text');
    if (!text.trim()) return;
    event.preventDefault();
    var input = el('url'), start = input.selectionStart, end = input.selectionEnd;
    var inserted = text.trim().split(/\s+/).join('\n') + '\n';
    input.value = input.value.slice(0, start) + inserted + input.value.slice(end);
    input.selectionStart = input.selectionEnd = start + inserted.length; resizeInput();
  });
  document.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 't') { event.preventDefault(); cycleTheme(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') { event.preventDefault(); void browse(); }
    else if (event.key === 'Escape') { event.preventDefault(); back(); }
    else if (event.key === 'Enter' && !event.shiftKey && event.target.tagName !== 'BUTTON') { event.preventDefault(); enter(); }
    else if (['choices', 'playlist'].indexOf(phase) !== -1 && ['ArrowUp', 'ArrowDown'].indexOf(event.key) !== -1) {
      event.preventDefault(); highlight = (highlight + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length; mark(); el('choices').children[highlight].focus();
    } else if (phase === 'input' && event.key === 'ArrowUp' && !el('url').value && history.length) {
      event.preventDefault(); el('url').value = history[historyIndex++ % history.length].split(/\s+/).join('\n'); resizeInput();
    } else if (phase === 'input' && event.key === 'Tab' && !el('url').value && event.target === el('url')) { event.preventDefault(); send({action: 'clipboard'}); }
  });
  window.addEventListener('beforeunload', stopWorker);
  try {
    var requireNode = cep_node.require; path = requireNode('path');
    var root = window.__adobe_cep__.getSystemPath('extension');
    if (/^file:/i.test(root)) root = requireNode('url').fileURLToPath(root);
    var fs = requireNode('fs'); config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
    if (config.packaged) {
      var platformKey = cep_node.process.platform + '-' + cep_node.process.arch;
      var runtime = config.runtimes[platformKey];
      if (!runtime) throw new Error('This download does not support your platform (' + platformKey + '). Get the matching installer.');
      config.node = path.join(root, runtime);
      config.worker = path.join(root, 'worker', 'premiere-worker.js');
      config.runtimeManifest = path.join(root, 'runtime-manifest.json');
      config.cwd = path.join(requireNode('os').homedir(), '.bonk');
      fs.mkdirSync(config.cwd, {recursive: true});
      if (cep_node.process.platform === 'darwin') {
        // Adobe may install into a read-only directory or drop executable bits.
        // Copy the verified Node binary into the user's private runtime cache.
        var crypto = requireNode('crypto');
        var expected = config.runtimeHashes[platformKey];
        if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('Invalid Node runtime manifest.');
        var cacheDirectory = path.join(config.cwd, 'node', expected);
        var cachedNode = path.join(cacheDirectory, 'node');
        var cachedHash = '';
        try { cachedHash = crypto.createHash('sha256').update(fs.readFileSync(cachedNode)).digest('hex'); } catch (_) {}
        if (cachedHash !== expected) {
          var binary = fs.readFileSync(config.node);
          if (crypto.createHash('sha256').update(binary).digest('hex') !== expected) throw new Error('Node runtime verification failed. Reinstall Bonk.');
          fs.mkdirSync(cacheDirectory, {recursive: true});
          var temporaryNode = path.join(cacheDirectory, 'node-' + crypto.randomBytes(8).toString('hex'));
          try {
            fs.writeFileSync(temporaryNode, binary, {flag: 'wx', mode: 493});
            fs.renameSync(temporaryNode, cachedNode);
          } finally { if (fs.existsSync(temporaryNode)) fs.unlinkSync(temporaryNode); }
        }
        fs.chmodSync(cachedNode, 493);
        config.node = cachedNode;
      }
    }
    assets = JSON.parse(fs.readFileSync(path.join(root, 'assets.json'), 'utf8'));
    el('logo').textContent = assets.logo.join('\n');
    try { var remembered = localStorage.getItem('bonk-theme'); if (assets.themes[remembered]) theme = remembered; } catch (_) {}
    applyTheme(); spawn = requireNode('child_process').spawn;
    screen('input'); startWorker(); refresh().catch(function (error) { status(error.message); });
  } catch (error) { status('Run npm run premiere:install, then restart Premiere.\n' + error.message); el('bonk').disabled = true; }
}());
