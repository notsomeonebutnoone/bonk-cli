/* ExtendScript: keep ES3 compatible. Values cross the bridge as encoded JSON. */
var BonkHost = (function () {
    function quote(value) {
        return '"' + String(value).replace(/[\\"\x00-\x1f]/g, function (c) {
            return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    }
    function reply(value) {
        var fields = [];
        for (var key in value) {
            if (value.hasOwnProperty(key)) {
                var item = value[key];
                fields.push(quote(key) + ':' + (item === null ? 'null' : item === true ? 'true' : quote(item)));
            }
        }
        return '{' + fields.join(',') + '}';
    }
    function project() {
        if (!app.project || !app.project.path) throw new Error('Open and save a Premiere project first.');
        return app.project;
    }
    function findBin(root, id) {
        if (String(root.nodeId) === String(id)) return root;
        for (var i = 0; i < root.children.numItems; i++) {
            var item = root.children[i];
            if (item.type === ProjectItemType.BIN) {
                var found = findBin(item, id);
                if (found) return found;
            }
        }
        return null;
    }
    return {
        target: function () {
            try {
                var p = project();
                var bin = p.getInsertionBin() || p.rootItem;
                return reply({projectPath: p.path, binId: String(bin.nodeId), binName: bin.name,
                    outDir: new File(p.path).parent.fsName + '/Bonk Media'});
            } catch (e) { return reply({error: String(e)}); }
        },
        folder: function () {
            var folder = Folder.selectDialog('Choose where Bonk saves downloaded media');
            return reply({path: folder ? folder.fsName : null});
        },
        importMedia: function (projectPath, binId, filepath) {
            try {
                var request = {projectPath: decodeURIComponent(projectPath), binId: decodeURIComponent(binId), filepath: decodeURIComponent(filepath)};
                var p = project();
                if (p.path !== request.projectPath) throw new Error('The active project changed. Return to the original project and retry import.');
                var bin = findBin(p.rootItem, request.binId);
                if (!bin) throw new Error('The target bin no longer exists. Select another bin and retry import.');
                if (!new File(request.filepath).exists) throw new Error('The downloaded file is missing.');
                p.importFiles([request.filepath], true, bin, false);
                // Verify the actual bin contents; host versions differ in return values.
                var expected = new File(request.filepath).fsName;
                for (var i = 0; i < bin.children.numItems; i++) {
                    var item = bin.children[i];
                    if (item.type !== ProjectItemType.BIN && new File(item.getMediaPath()).fsName === expected) {
                        return reply({ok: true});
                    }
                }
                throw new Error('Premiere did not import the file. The download is saved; retry import.');
            } catch (e) { return reply({error: String(e)}); }
        }
    };
}());
