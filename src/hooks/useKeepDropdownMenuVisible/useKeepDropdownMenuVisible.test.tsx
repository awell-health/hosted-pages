import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getScrollDistance,
  useKeepDropdownMenuVisible,
} from './useKeepDropdownMenuVisible'

describe('getScrollDistance', () => {
  const visible = { visibleTop: 0, visibleBottom: 500 }

  it('does not scroll when the menu already fits', () => {
    expect(
      getScrollDistance({ ...visible, inputTop: 100, menuBottom: 440 })
    ).toBe(0)
  })

  it('scrolls by the hidden part of the menu plus its margin', () => {
    expect(
      getScrollDistance({ ...visible, inputTop: 400, menuBottom: 700 })
    ).toBe(208)
  })

  it('never scrolls the dropdown label out of view', () => {
    // Only 100px - 56px label allowance of headroom above the input.
    expect(
      getScrollDistance({ ...visible, inputTop: 100, menuBottom: 900 })
    ).toBe(44)
  })
})

const rect = (top: number, bottom: number) => ({ top, bottom } as DOMRect)

const Form = () => {
  const ref = useRef<HTMLDivElement>(null)
  useKeepDropdownMenuVisible(ref)
  return (
    <div data-testid="scroller" style={{ overflowY: 'auto' }}>
      <div ref={ref} style={{ display: 'contents' }}>
        <input
          role="combobox"
          aria-controls="menu"
          aria-expanded="true"
          data-testid="dropdown"
        />
        <div id="menu" role="listbox" />
        <input data-testid="text" />
      </div>
    </div>
  )
}

describe('useKeepDropdownMenuVisible', () => {
  const viewportListeners = new Map<string, () => void>()
  const viewport = {
    offsetTop: 0,
    height: 800,
    addEventListener: vi.fn((type: string, listener: () => void) =>
      viewportListeners.set(type, listener)
    ),
    removeEventListener: vi.fn((type: string) =>
      viewportListeners.delete(type)
    ),
  }

  const setup = () => {
    const view = render(<Form />)
    const scroller = view.getByTestId('scroller')
    const dropdown = view.getByTestId('dropdown')
    const menu = document.getElementById('menu') as HTMLElement

    // The last dropdown of a form that exactly fills an 800px screen.
    scroller.getBoundingClientRect = () => rect(0, 740)
    dropdown.getBoundingClientRect = () => rect(480, 520)
    menu.getBoundingClientRect = () => rect(520, 732)
    Object.defineProperties(scroller, {
      scrollHeight: { value: 740, configurable: true },
      clientHeight: { value: 740, configurable: true },
    })
    return { ...view, scroller, dropdown }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    viewport.height = 800
    viewportListeners.clear()
    vi.stubGlobal('visualViewport', viewport)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('leaves the form alone while the menu fits', () => {
    const { scroller, dropdown } = setup()

    dropdown.focus()
    vi.runAllTimers()

    expect(scroller.scrollTop).toBe(0)
    expect(scroller.style.paddingBottom).toBe('')
  })

  it('scrolls the menu above the keyboard, adding scroll room at the end of the form', () => {
    const { scroller, dropdown } = setup()
    dropdown.focus()
    vi.runAllTimers()

    // The on-screen keyboard opens and covers the menu entirely.
    viewport.height = 500
    viewportListeners.get('resize')?.()
    vi.runAllTimers()

    // 732 + 8 margin - 500 visible = 240px hidden, and no scroll room to spare.
    expect(scroller.scrollTop).toBe(240)
    expect(scroller.style.paddingBottom).toBe('240px')
  })

  it('removes the extra scroll room when the dropdown loses focus', () => {
    const { scroller, dropdown, getByTestId } = setup()
    dropdown.focus()
    viewport.height = 500
    viewportListeners.get('resize')?.()
    vi.runAllTimers()

    getByTestId('text').focus()

    expect(scroller.style.paddingBottom).toBe('')
    expect(viewportListeners.size).toBe(0)
  })

  it('ignores fields that are not dropdowns', () => {
    const { scroller, getByTestId } = setup()

    getByTestId('text').focus()
    vi.runAllTimers()

    expect(viewport.addEventListener).not.toHaveBeenCalled()
    expect(scroller.scrollTop).toBe(0)
  })
})
