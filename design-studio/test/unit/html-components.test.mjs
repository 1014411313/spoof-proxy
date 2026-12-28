import test from 'node:test'
import assert from 'node:assert/strict'
import { COMP_DIR, COMP_NAME, LIMITS, expandComponents, isComponentRel, usesComponents } from '../../src/html-components/index.mjs'

function expand(html, components, options = {}) {
  return expandComponents(html, {
    page: options.page || 'home.html',
    placeholders: options.placeholders,
    read: (relativePath) => components[relativePath] ?? null,
  })
}

test('component identifiers and paths accept only safe lower-case relative component names', () => {
  assert.equal(COMP_DIR, 'components')
  assert.equal(COMP_NAME.test('activity-card'), true)
  assert.equal(COMP_NAME.test('Activity-card'), false)
  assert.equal(COMP_NAME.test('activity--card'), false)
  assert.equal(isComponentRel('components/activity-card.html'), true)
  assert.equal(isComponentRel('components\\activity-card.html'), true)
  assert.equal(isComponentRel('../components/activity-card.html'), false)
  assert.equal(isComponentRel('components/Activity-card.html'), false)
  assert.equal(LIMITS.depth, 8)
  assert.equal(LIMITS.inputBytes, 8 * 1024 * 1024)
})

test('component expansion interpolates values, fills slots, and reports used dependencies', () => {
  const components = {
    'components/card.html': '<article class="card"><h2>{{title}}</h2><slot></slot></article>',
  }
  const source = '<main><c-card title="A &amp; B"><button>Open</button></c-card></main>'
  assert.equal(usesComponents(source), true)
  const output = expand(source, components)
  assert.deepEqual(output.errors, [])
  assert.deepEqual(output.used, ['card'])
  assert.deepEqual(output.deps, ['components/card.html'])
  assert.match(output.html, /<h2>A &amp; B<\/h2>/)
  assert.match(output.html, /<button>Open<\/button>/)
  assert.doesNotMatch(output.html, /<c-card|<slot/)
})

test('component expansion rejects missing definitions and unsafe executable content', () => {
  const missing = expand('<c-unknown/>', {})
  assert.equal(missing.errors.length, 1)
  assert.equal(missing.errors[0].code, 'missing')
  assert.match(missing.html, /data-dsh-comp-error/)

  const executable = expand('<c-card/>', {
    'components/card.html': '<div><script>alert(1)</script></div>',
  })
  assert.equal(executable.errors.length, 1)
  assert.equal(executable.errors[0].code, 'script')

  const invalidInput = expandComponents(null, { read: () => null })
  assert.equal(invalidInput.errors[0].code, 'invalid-input')
  assert.equal(invalidInput.html, '')
})

test('component expansion rejects missing required parameters and recursive references', () => {
  const required = expand('<c-item/>', { 'components/item.html': '<b>{{label}}</b>' })
  assert.equal(required.errors[0].code, 'required')

  const cyclic = expand('<c-a/>', {
    'components/a.html': '<div><c-b/></div>',
    'components/b.html': '<div><c-a/></div>',
  })
  assert.equal(cyclic.errors[0].code, 'cycle')
})
