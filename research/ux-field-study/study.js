// A local interaction study. All stories are fictional; no engine, network or storage.
const $ = id => document.getElementById(id)
const paths = {
  plus: 'M4 12h16M12 4v16',
  clip: 'M8 13l8-8a3 3 0 0 1 4 4L10 19a5 5 0 0 1-7-7l9-9M7 13l-1 1a2 2 0 0 0 3 3l9-9',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  write: 'M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5M9 15l1-4 8-8 3 3-8 8-4 1Z',
  search: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 1 0 0-15M16 16l5 5',
  tray: 'M3 13l3-8h12l3 8v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 13h5l2 3h4l2-3h5',
  laptop: 'M5 16V6q0-1 1-1h12q1 0 1 1v10M2 16h20l-2 3H4Z',
  stack: 'M8 8h11q2 0 2 2v8q0 2-2 2H8q-2 0-2-2v-8q0-2 2-2ZM3 14V6q0-2 2-2h10',
  diff: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM9 6v6M6 9h6m0 7h6',
  check: 'M4 12l5 5L20 6', right: 'M9 5l7 7-7 7', left: 'M15 5l-7 7 7 7',
  up: 'M12 20V4M5 11l7-7 7 7', down: 'M6 9l6 6 6-6', close: 'M6 6l12 12M6 18 18 6',
  folder: 'M3 7q0-2 2-2h5l2 3h7q2 0 2 2v7q0 2-2 2H5q-2 0-2-2Z',
  branch: 'M6 3v12m0 0a3 3 0 1 0 .1 0M18 3a3 3 0 1 0 .1 0M9 16q9 0 9-7',
  shield: 'M12 3l8 3v5q0 6-8 10-8-4-8-10V6ZM9 12l2 2 4-5',
  question: 'M12 3a9 9 0 1 0 .1 0M9 9a3 3 0 1 1 5 2l-2 2v1m0 3h.1',
  running: 'M20 12a8 8 0 1 1-8-8M16 5l3 2', unread: 'M12 8a4 4 0 1 0 .1 0Z',
  task: 'M5 4h14q1 0 1 1v14q0 1-1 1H5q-1 0-1-1V5q0-1 1-1ZM8 12l3 3 5-6'
}
const icon = (name, style = '') => '<svg aria-hidden="true" class="'+style+'" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon))
$('theme').onclick = () => {
  $('theme').innerHTML = icon(document.documentElement.classList.toggle('dark') ? 'sun' : 'moon')
}

const groups = [
  [
    ['question','Keep both shortcuts?', 'Atlas','Keyboard navigation','This Mac','18m','Should ⌘J still open the terminal?', 'The new quick switcher uses the same shortcut. Keeping ⌘J for Terminal avoids breaking existing muscle memory.','Keep ⌘J for Terminal'],
    ['shield','Read test fixtures', 'Studio','Import preview','Build Mac','12m','Allow reading the fixtures folder?', 'The importer wants to read ~/Samples/fixtures outside the project. This would apply once, on Build Mac.','Allow once'],
    ['task','Check Korean wrapping','Field Notes','한글 줄바꿈 점검','This Mac','8m','Review the Korean title at 125% zoom','The last word wraps onto a line by itself. Check the two-line layout before release.','View sample'],
    ['question','Choose a cache policy','Atlas','Offline support','Build Mac','5m','When should offline notes expire?', 'The current design keeps local drafts and expires downloaded previews after 30 days.','Keep 30 days'],
    ['task','Review migration plan','Studio','Database migration','Lab · Offline','3m','Review the rollback steps','The last update is from a disconnected host. Reconnect to check whether this request is still open.']
  ],
  [
    ['running','Indexing attachments','Atlas','Offline index','Build Mac','now','Indexing attachments','The first pass finished. Checking links in the remaining notebooks.'],
    ['running','Testing the importer','Studio','Photo import','This Mac','1m','Running the importer tests','Checking large photo libraries and duplicate filenames.'],
    ['running','Rendering the proof','Field Notes','출판용 PDF','This Mac','2m','Rendering the print proof','Preparing the cover and index pages.']
  ],
  [
    ['unread','Fixed sort order','Atlas','Sort pinned notes','This Mac','4m','Pinned notes stay first','The new sort preserves the order of pins. Five tests passed.'],
    ['unread','Export is ready','Field Notes','Fall edition','This Mac','9m','The fall edition is ready','Exported the PDF with embedded type and a linked index.']
  ]
]
const present = ['check','Restore reading position','Atlas','Restore reading position','This Mac','now']
const blank = ['write','New session','Atlas','New session','This Mac','']
const sessions = [present, ...groups.flat()]
function button(container, html, action) {
  const el = document.createElement('button')
  el.innerHTML = html // fixture strings only
  el.onclick = action
  container.append(el)
  return el
}
function note(title,text) {
  $('caption').textContent = title
  $('copy').textContent = text
  $('note').showModal()
}
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close()
const draft = document.querySelector('textarea')
const drafts = new Map()
let current = present, split = false
const narrow = matchMedia('(max-width: 1060px)')
function updatePane() {
  document.querySelector('article').inert = narrow.matches && split && current === present
}
narrow.onchange = updatePane
function toggleDiff(open) {
  split = open
  $('changes').setAttribute('aria-expanded',String(open))
  $('review').hidden = !open
  updatePane()
  if (open && narrow.matches) $('hide').focus()
}
$('changes').onclick = () => toggleDiff(!split)
$('openDiff').onclick = () => toggleDiff(true)
$('hide').onclick = () => { toggleDiff(false); $('changes').focus() }
draft.oninput = () => { $('send').disabled = !draft.value.trim() }
$('send').onclick = () => note('Preview only · nothing sent',draft.value)
$('mode').onclick = () => note('Auto · this session','Permission mode is shown before you send. This study does not change permissions.')
for (const b of $('add').children) b.onclick = () => {
  $('add').hidePopover()
  note(b.textContent,'Study only. No file picker, access change or command will run.')
}
const options = new Map()
function refreshOptions() {
  for (const [key,id] of [['models','picked'],['levels','effort']]) {
    const selected = options.get(current)[key]
    $(id).textContent = selected
    for (const b of $(key).children) {
      b.setAttribute('aria-pressed',String(b.textContent === selected))
      b.onclick = () => {
        options.get(current)[key] = b.textContent
        refreshOptions()
      }
    }
  }
}
function visit(row) {
  if (row !== present && row !== blank) return overview(groups.findIndex(g => g.includes(row)),row)
  if (current !== row) {
    drafts.set(current,draft.value)
    draft.value = drafts.get(row) || ''
    draft.oninput()
    current = row
  }
  if (!options.has(row)) options.set(row,{models:'Opus 5.5',levels:'High'})
  refreshOptions()
  const start = row === blank
  document.body.classList.toggle('start',start)
  $('changes').hidden = start
  $('review').hidden = start || !split
  updatePane()
  $('title').textContent = row[3]
  draft.placeholder = start ? 'Describe a task or ask a question…' : 'Ask a follow-up…'
  $('new').classList.toggle('active',start)
  $('origin').classList.toggle('active',!start)
  if (start) draft.focus()
  else if (split && narrow.matches) $('hide').focus()
}
$('new').onclick = $('compose').onclick = () => visit(blank)
for (const project of new Set(sessions.map(s => s[2]))) {
  const heading = document.createElement('h3')
  heading.textContent = project
  $('projects').append(heading)
  for (const row of sessions.filter(s => s[2] === project)) {
    const [type,,,name,host,age] = row
    const state = groups[0].includes(row) ? 'waiting' : 'done'
    const el = button($('projects'),icon(type,state+' '+type)+'<span class="ell">'+name+'</span><span class="time">'+(host.includes('Offline') ? 'Offline' : age)+'</span>',() => visit(row))
    el.title = name+' · '+host+' · '+type
    el.setAttribute('aria-label',el.title)
    if (row === present) el.id = 'origin'
  }
}
visit(present)

let filter = 0
const active = [0,0,0]
const filters = [...$('filters').children]
filters.forEach((el,i) => { el.onclick = () => overview(i) })
function overview(index = filter,row) {
  filter = index
  const items = groups[index]
  if (row) active[index] = items.indexOf(row)
  filters.forEach((el,i) => el.setAttribute('aria-pressed',String(i === filter)))
  $('return').textContent = 'Return to '+current[3]
  $('requests').replaceChildren()
  items.forEach((entry,i) => {
    const [type,action,project,,host,age] = entry
    const el = button($('requests'),icon(type,filter === 0 ? 'waiting' : type)+'<span>'+action+'<small>'+project+(host.includes('Offline') ? ' · Offline' : '')+' · '+age+'</small></span>',() => select(i))
    el.className = 'request'
  })
  if (!$('queue').open) $('queue').showModal()
  select(active[index])
}
// A pager button keeps focus for repeated activation until it disables; then the selected row takes it.
function select(i,pager) {
  const items = groups[filter]
  if (!items[i]) return
  active[filter] = i
  const [type,,project,name,host,,title,body,example] = items[i]
  $('progress').textContent = (i+1)+' of '+items.length
  $('prev').disabled = i === 0
  $('next').disabled = i === items.length-1
  const row = $('requests').children[i]
  for (const child of $('requests').children) {
    child.classList.toggle('active',child === row)
    child.setAttribute('aria-current',String(child === row))
  }
  if (pager?.disabled !== false) row.focus()
  else row.scrollIntoView({block:'nearest'})
  $('detail').innerHTML = '<small>'+project+' / '+name+' · '+host+'</small><h3>'+title+'</h3><p>'+body+'</p>'
  if (example) {
    const controls = document.createElement('div')
    controls.className = 'answers'
    $('detail').append(controls)
    for (const action of type === 'shield' ? ['Deny',example] : [example]) {
      button(controls,action,() => note('Preview: '+action+' · '+host,'No decision submitted. This request stays open.'))
    }
    $('detail').insertAdjacentHTML('beforeend','<small>Preview only · no action will run</small>')
  }
}
$('inbox').onclick = () => overview()
$('tasks').onclick = () => overview(0)
$('prev').onclick = () => select(active[filter]-1,$('prev'))
$('next').onclick = () => select(active[filter]+1,$('next'))
$('queue').onkeydown = e => {
  if (['ArrowDown','ArrowUp'].includes(e.key)) {
    e.preventDefault()
    select(active[filter]+(e.key === 'ArrowDown' ? 1 : -1))
  }
}
for (const row of groups[0].slice(0,2)) button($('preview'),icon(row[0])+'<span>'+row[1]+'</span>',() => visit(row))
button($('preview'),'3 more requests',() => overview(0,groups[0][2]))

const query = document.querySelector('#finder input')
query.oninput = () => {
  const term = query.value.trim().toLowerCase()
  $('results').replaceChildren()
  for (const row of [blank,...sessions]) {
    if (!row.slice(1,5).join(' ').toLowerCase().includes(term)) continue
    button($('results'),icon(row[0])+row[3]+'<small>'+row[2]+'</small>',() => {
      $('finder').close()
      visit(row)
    })
  }
  if (!$('results').childElementCount) $('results').innerHTML = '<p>No matching sessions or projects. Try a shorter name.</p>'
}
function search() {
  query.value = ''
  query.oninput()
  $('finder').showModal()
  query.focus()
}
$('search').onclick = $('tabs').onclick = search
$('finder').onkeydown = e => {
  if (e.isComposing) return
  const list = [query,...$('results').children].filter(el => el.matches('input,button'))
  const pos = list.indexOf(e.target)
  if (pos === -1) return
  if (e.key === 'Enter' && !pos) list[1]?.click()
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    list[pos+(e.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }
}
document.addEventListener('keydown',e => {
  if (e.isComposing || document.querySelector('dialog[open],:popover-open')) return
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search() }
  if (e.key === 'Escape' && split && current === present) $('hide').click()
})
// Restore a direct pointer detour from writing; keyboard navigation returns to its invoking button.
let caret
document.addEventListener('pointerdown',event => {
  if ($('queue').open) return
  caret = document.activeElement === draft && event.target.closest('#inbox,#preview,#projects,#tasks')
    ? [draft.selectionStart,draft.selectionEnd] : null
},true)
$('queue').addEventListener('close',() => {
  if (caret) { draft.focus(); draft.setSelectionRange(...caret) }
  caret = null
})
