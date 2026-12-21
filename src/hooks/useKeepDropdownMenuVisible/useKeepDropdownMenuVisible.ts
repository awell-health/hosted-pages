import { RefObject, useEffect } from 'react'

/**
 * Keeps an open dropdown menu inside the part of the page the patient can see.
 *
 * ui-library renders dropdown questions with react-select, opening downward and
 * locking page scroll while the menu is open. react-select only scrolls the
 * menu into view on desktop user agents (`menuShouldScrollIntoView` defaults to
 * `!isMobileDevice()`), and it sizes the menu against `window.innerHeight`,
 * which does not shrink when the on-screen keyboard opens. On a phone, a
 * dropdown near the end of a form therefore opens underneath the keyboard, with
 * no scroll room left to reach it — which is also why this does not reproduce
 * in a desktop browser resized to phone width.
 *
 * While a dropdown's search input has focus we measure the menu against the
 * visual viewport (which does account for the keyboard) and scroll the form up
 * by whatever is hidden, adding temporary scroll room when the dropdown is the
 * last thing on the page.
 */

/** Gap react-select leaves below the menu. */
const MENU_MARGIN_PX = 8
/** Room kept above the search input so the question label stays readable. */
const LABEL_ALLOWANCE_PX = 56

const DROPDOWN_INPUT_SELECTOR = 'input[role="combobox"]'

interface ScrollDistanceInput {
  menuBottom: number
  inputTop: number
  visibleTop: number
  visibleBottom: number
}

/**
 * How far the form has to scroll up to reveal the menu, never so far that the
 * dropdown's own label and input leave the top of the visible area.
 */
export const getScrollDistance = ({
  menuBottom,
  inputTop,
  visibleTop,
  visibleBottom,
}: ScrollDistanceInput): number => {
  const hidden = menuBottom + MENU_MARGIN_PX - visibleBottom
  if (hidden <= 0) {
    return 0
  }
  const headroom = inputTop - LABEL_ALLOWANCE_PX - visibleTop
  return Math.max(0, Math.round(Math.min(hidden, headroom)))
}

const findScrollParent = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement
  while (parent) {
    const { overflowY } = window.getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent
    }
    parent = parent.parentElement
  }
  return null
}

export const useKeepDropdownMenuVisible = (
  containerRef: RefObject<HTMLElement>
): void => {
  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }

    let stopTracking: (() => void) | undefined

    const track = (input: HTMLElement) => {
      const scrollParent = findScrollParent(input)
      if (!scrollParent) {
        return
      }
      const viewport = window.visualViewport
      const originalPaddingBottom = scrollParent.style.paddingBottom
      let frame: number | undefined

      const reveal = () => {
        const menuId = input.getAttribute('aria-controls')
        const menu = menuId ? document.getElementById(menuId) : null
        if (!menu) {
          return
        }
        const scrollArea = scrollParent.getBoundingClientRect()
        const viewportTop = viewport?.offsetTop ?? 0
        const viewportBottom =
          viewportTop + (viewport?.height ?? window.innerHeight)

        const distance = getScrollDistance({
          menuBottom: menu.getBoundingClientRect().bottom,
          inputTop: input.getBoundingClientRect().top,
          visibleTop: Math.max(scrollArea.top, viewportTop),
          visibleBottom: Math.min(scrollArea.bottom, viewportBottom),
        })
        if (distance === 0) {
          return
        }

        const scrollRoom =
          scrollParent.scrollHeight -
          scrollParent.clientHeight -
          scrollParent.scrollTop
        if (distance > scrollRoom) {
          const paddingBottom =
            parseFloat(window.getComputedStyle(scrollParent).paddingBottom) || 0
          scrollParent.style.paddingBottom = `${
            paddingBottom + distance - scrollRoom
          }px`
        }
        scrollParent.scrollTop += distance
      }

      // The menu mounts, and the keyboard resizes the viewport, after focus.
      const scheduleReveal = () => {
        if (frame !== undefined) {
          window.cancelAnimationFrame(frame)
        }
        frame = window.requestAnimationFrame(reveal)
      }

      scheduleReveal()
      viewport?.addEventListener('resize', scheduleReveal)
      viewport?.addEventListener('scroll', scheduleReveal)

      stopTracking = () => {
        if (frame !== undefined) {
          window.cancelAnimationFrame(frame)
        }
        viewport?.removeEventListener('resize', scheduleReveal)
        viewport?.removeEventListener('scroll', scheduleReveal)
        // setProperty with '' removes the declaration (plain assignment of ''
        // is not honoured by every CSSOM implementation, jsdom included).
        scrollParent.style.setProperty('padding-bottom', originalPaddingBottom)
        stopTracking = undefined
      }
    }

    const handleFocusIn = (event: FocusEvent) => {
      stopTracking?.()
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.matches(DROPDOWN_INPUT_SELECTOR)
      ) {
        track(target)
      }
    }
    const handleFocusOut = () => stopTracking?.()

    container.addEventListener('focusin', handleFocusIn)
    container.addEventListener('focusout', handleFocusOut)
    return () => {
      stopTracking?.()
      container.removeEventListener('focusin', handleFocusIn)
      container.removeEventListener('focusout', handleFocusOut)
    }
  }, [containerRef])
}
