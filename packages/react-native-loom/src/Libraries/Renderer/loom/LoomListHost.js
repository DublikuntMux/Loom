/**
 * The renderer's side of LoomList cells (Lists/LoomListBind.js): a host view of a cell registers its bindings (the
 * `loomBind` prop the compiler gives it, or the provenance a native component received as `loomProps`) with its cell,
 * and a commit flushes the lists' pending ops (programs, fields, cells) into the same buffer. Nothing here runs for a
 * view outside a cell.
 *
 * @format
 */
'use strict';

let flusher = null;
let cells = 0;

/** Cells exist (any list): events walk up for a cell to catch up (LoomEvents.js). */
function cellsMounted() {
  return cells > 0;
}

function countCells(delta) {
  cells += delta;
}

/** LoomListController installs the flush once a list exists. */
function setListFlusher(fn) {
  flusher = fn;
}

/** Before a commit of `container` is sent: the lists of that container write what they have pending. */
function flushLists(container) {
  if (flusher !== null) {
    flusher(container);
  }
}

function showEntry(show) {
  return ['?', show, ['l', 'flex'], ['l', 'none']];
}

/** The bindings of a host element, or null: its `loomBind`, or what a native component got as `loomProps`. */
function hostBindOf(props) {
  const bind = props.loomBind;
  if (bind != null) {
    return bind;
  }
  const provenance = props.loomProps;
  if (provenance == null) {
    return null;
  }
  if (provenance.adapter !== undefined) {
    // A library component's native view (an adapter, Lists/LoomListBind.js): its bindings from its final props.
    let entries;
    try {
      entries = provenance.adapter.host(provenance, props);
    } catch (error) {
      if (error == null || error.name !== 'Unbindable') {
        throw error;
      }
      provenance.cell.fail(error.message);
      return null;
    }
    return entries.length === 0 ? null : {cell: provenance.cell, entries};
  }
  if (provenance.host !== true) {
    return null;
  }
  const entries = [];
  for (const name in provenance.args) {
    entries.push([name, provenance.args[name]]);
  }
  if (provenance.show !== undefined) {
    entries.push(['style.display', showEntry(provenance.show)]);
  }
  if (provenance.getterSite !== undefined) {
    // From a props getter: the cell binds the site's props as its items show them.
    entries.getterSite = provenance.getterSite;
  }
  return entries.length === 0 && provenance.getterSite === undefined ? null : {cell: provenance.cell, entries};
}

function hasText(bind) {
  const entries = bind.entries;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i][0] === 'text') {
      return true;
    }
  }
  return false;
}

/**
 * Registers a host view's bindings with its cell. `textTag` is the raw text node a text binding writes (a text view's
 * reserved `tag + 2`, or a block's text node). Returns true when the view has a text binding.
 */
function registerHostBind(tag, textTag, props, type) {
  const bind = hostBindOf(props);
  if (bind === null) {
    return false;
  }
  bind.cell.bind(tag, textTag, bind.entries, type);
  return hasText(bind);
}

module.exports = {setListFlusher, flushLists, hostBindOf, registerHostBind, cellsMounted, countCells};
