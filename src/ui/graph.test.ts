import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeGraph, graphSvg } from './graph.ts'
import { reachableFrom, refLabels, relativeDate } from './format.ts'
import { changedRange, changeStarts, splitRows } from './diffmodel.ts'
import { buildFileTree } from './filetree.ts'
import { fileIconName } from './fileicons.ts'

const row = (hash: string, ...parents: string[]) => ({ hash, parents })

test('a straight history stays in lane 0 with one color', () => {
  const graph = computeGraph([row('c', 'b'), row('b', 'a'), row('a')])
  const color = graph[0].color
  assert.deepEqual(graph.map((g) => [g.lane, g.color, g.width]), [[0, color, 1], [0, color, 1], [0, color, 1]])
  assert.deepEqual(graph[0].incoming, [])
  assert.deepEqual(graph[1].incoming, [{ lane: 0, color }])
  assert.deepEqual(graph[2].outgoing, [])
})

test('a merge forks a lane for the second parent and joins it back at the fork point', () => {
  // m merges f (side) into b; both come from a.
  const graph = computeGraph([row('m', 'b', 'f'), row('f', 'a'), row('b', 'a'), row('a')])
  assert.deepEqual(graph[0].outgoing.map((s) => s.lane), [0, 1])
  assert.equal(graph[1].lane, 1)
  assert.deepEqual(graph[1].through.map((s) => s.lane), [0])
  assert.equal(graph[2].lane, 0)
  assert.deepEqual(graph[2].through.map((s) => s.lane), [1])
  assert.equal(graph[3].lane, 0)
  assert.deepEqual(graph[3].incoming.map((s) => s.lane).sort(), [0, 1])
  assert.notEqual(graph[1].color, graph[0].color)
})

test('two branch tips get their own lanes, and freed lanes are reused', () => {
  const graph = computeGraph([row('x', 'a'), row('y', 'a'), row('a', 'r'), row('z', 'r'), row('r')])
  assert.deepEqual(graph.map((g) => g.lane), [0, 1, 0, 1, 0])
  assert.ok(graphSvg(graph[0], { head: true }).includes(`class="node head c${graph[0].color}"`))
})

test('stacked branches and merged side branches each get their own color, like JetBrains IDEs', () => {
  const ref = (hash: string, refs: string[], ...parents: string[]) => ({ hash, parents, refs })
  // feature/b (b2, b1) is based on feature/a (a2, a1), which is based on main (m2, which merged s1).
  const graph = computeGraph([
    ref('b2', ['refs/heads/feature/b'], 'b1'),
    ref('b1', [], 'a2'),
    ref('a2', ['refs/heads/feature/a', 'refs/remotes/origin/feature/a'], 'a1'),
    ref('a1', [], 'm2'),
    ref('m2', ['refs/heads/main', 'refs/remotes/origin/main'], 'm1', 's1'),
    ref('s1', [], 'm1'),
    ref('m1', [], 'r'),
    ref('r', [])
  ])
  const [b2, b1, a2, a1, m2, s1, m1, r] = graph.map((g) => g.color)
  assert.equal(m2, 0, 'the trunk keeps the first color')
  assert.deepEqual([m1, r], [m2, m2])
  assert.equal(a1, a2)
  assert.equal(b1, b2)
  assert.notEqual(a2, m2)
  assert.notEqual(b2, a2)
  assert.notEqual(s1, m2)
  assert.deepEqual(graph.map((g) => g.lane), [0, 0, 0, 0, 0, 1, 0, 0])
  // The fork edge from a1 down to m2 keeps feature/a's color, and the merge edge to s1 takes s1's.
  assert.equal(graph[3].outgoing[0].color, a1)
  assert.equal(graph[4].outgoing[1].color, s1)
  assert.equal(graph[5].outgoing[0].color, s1)
})

test('a branch color depends on its name, not on the commits loaded around it', () => {
  const tip = (name: string) => ({ hash: 'x', parents: ['y'], refs: [`refs/heads/${name}`] })
  const one = computeGraph([tip('feature/a'), row('y', 'z'), row('z')])[0].color
  const two = computeGraph([row('w', 'x'), tip('feature/a'), row('y')])[1].color
  assert.equal(one, two)
})

test('relative dates', () => {
  const now = new Date(2026, 0, 15, 15, 0).getTime()
  const at = (d: Date) => d.getTime() / 1000
  assert.equal(relativeDate(at(new Date(2026, 0, 15, 14, 59, 40)), now), 'Moments ago')
  assert.equal(relativeDate(at(new Date(2026, 0, 15, 14, 55)), now), '5 minutes ago')
  assert.equal(relativeDate(at(new Date(2026, 0, 15, 13, 30)), now), '1 hour ago')
  assert.equal(relativeDate(at(new Date(2026, 0, 15, 9, 5)), now), 'Today 09:05')
  assert.equal(relativeDate(at(new Date(2026, 0, 14, 22, 1)), now), 'Yesterday 22:01')
})

test('ref labels merge a branch with its remote counterparts', () => {
  const labels = refLabels(['refs/heads/main', 'refs/remotes/origin/main', 'refs/remotes/origin/dev', 'refs/tags/v1', 'refs/heads/a'], 'main')
  assert.deepEqual(
    labels.map((l) => [l.kind, l.text, !!l.current]),
    [['local', 'origin & main', true], ['local', 'a', false], ['remote', 'origin/dev', false], ['tag', 'v1', false]]
  )
})

test('reachability follows parents from HEAD', () => {
  const rows = [row('x', 'a'), row('y', 'a'), row('a')].map((r) => ({ ...r, author: '', email: '', authorTime: 0, committer: '', commitTime: 0, subject: '', refs: [] }))
  assert.deepEqual([...reachableFrom('y', rows)].sort(), ['a', 'y'])
})

test('side-by-side rows pair deletions with additions and highlight the changed middle', () => {
  const lines = [
    { kind: ' ' as const, text: 'a', old: 1, new: 1 },
    { kind: '-' as const, text: 'let x = 1', old: 2 },
    { kind: '-' as const, text: 'gone', old: 3 },
    { kind: '+' as const, text: 'let x = 42', new: 2 }
  ]
  const rows = splitRows({ oldStart: 1, newStart: 1, section: '', lines })
  assert.deepEqual(rows, [{ left: lines[0], right: lines[0] }, { left: lines[1], right: lines[3] }, { left: lines[2], right: undefined }])
  assert.deepEqual(changedRange('let x = 1', 'let x = 42'), [8, 9, 10])
  assert.equal(changedRange('abc', 'xyz'), null)
  assert.deepEqual(changeStarts([false, true, true, false, true], Boolean), [1, 4])
})

test('changed files group into folders, joining single-child folder chains', () => {
  const tree = buildFileTree(['app/core/src/main/java/A.java', 'app/core/src/main/resources/META-INF/x', 'app/core/src/test/java/ATest.java', 'README.md'])
  const names = (d: typeof tree): unknown => [d.name, d.count, d.dirs.map(names), d.files]
  assert.deepEqual(names(tree), ['', 4, [['app/core/src', 3, [['main', 2, [['java', 1, [], [0]], ['resources/META-INF', 1, [], [1]]], []], ['test/java', 1, [], [2]]], []]], [3]])
})

test('file icons follow Orca: known names first, then the extension, else a plain file', () => {
  assert.deepEqual(
    ['src/App.tsx', 'package.json', 'README.md', 'config/app.json', '.env.local', 'Dockerfile.dev', 'dist.tar.gz', '.gitignore', 'notes', 'docs/a.PNG'].map(fileIconName),
    ['file-code', 'file-box', 'file-text', 'file-braces', 'file-lock', 'file-cog', 'file-archive', 'file-sliders', 'file', 'file-image']
  )
})
