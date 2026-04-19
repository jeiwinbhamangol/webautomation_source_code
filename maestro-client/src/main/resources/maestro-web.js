(function ( maestro ) {
    const INVALID_TAGS = new Set(['noscript', 'script', 'br', 'img', 'svg', 'g', 'path', 'style', 'link', 'meta', 'head', 'title'])

    // Tags that are always considered interactive/meaningful
    const INTERACTIVE_TAGS = new Set([
        'a', 'button', 'input', 'select', 'textarea', 'details', 'summary',
        'label', 'option', 'datalist', 'output', 'meter', 'progress',
        'video', 'audio', 'canvas', 'dialog', 'menu', 'menuitem'
    ])

    // Roles that indicate interactive elements
    const INTERACTIVE_ROLES = new Set([
        'button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox',
        'menuitemradio', 'switch', 'slider', 'spinbutton', 'combobox', 'listbox',
        'searchbox', 'textbox', 'option', 'treeitem', 'gridcell', 'row',
        'tabpanel', 'alert', 'alertdialog', 'dialog', 'tooltip',
        'navigation', 'banner', 'complementary', 'contentinfo', 'main',
        'search', 'form'
    ])

    const isInvalidTag = (node) => {
        return INVALID_TAGS.has(node.tagName.toLowerCase())
    }

    // Synthetic nodes do not truly have a visual representation in the DOM, but they are still visible to the user.
    const isSynthetic = (node) => {
        return node.tagName.toLowerCase() === 'option'
    }

    /**
     * Check if a node is an interactive/meaningful element that should be annotated.
     * Includes: buttons, links, inputs, selects, textareas, radio buttons,
     * checkboxes, calendars, dropdowns, and any element with interactive roles or event handlers.
     */
    const isInteractiveElement = (node) => {
        const tag = node.tagName.toLowerCase()

        // Always interactive tags
        if (INTERACTIVE_TAGS.has(tag)) return true

        // Check ARIA role
        const role = (node.getAttribute('role') || '').toLowerCase()
        if (INTERACTIVE_ROLES.has(role)) return true

        // Check for tabindex (makes element focusable/interactive)
        if (node.hasAttribute('tabindex') && node.getAttribute('tabindex') !== '-1') return true

        // Check for click handlers or contenteditable
        if (node.hasAttribute('onclick') || node.hasAttribute('onmousedown') || node.hasAttribute('onmouseup')) return true
        if (node.isContentEditable) return true

        // Check for data-testid or aria-label (indicates a meaningful element)
        if (node.hasAttribute('data-testid')) return true

        // Check for cursor pointer style (often indicates clickable)
        try {
            const style = window.getComputedStyle(node)
            if (style.cursor === 'pointer') return true
        } catch (e) {}

        return false
    }

    /**
     * Check if a node has meaningful direct text content (not from children)
     */
    const hasDirectText = (node) => {
        const childNodes = [...(node.childNodes || [])].filter(n => n.nodeType === Node.TEXT_NODE)
        const text = childNodes.map(n => n.textContent.trim()).join('').trim()
        return text.length > 0
    }

    /**
     * Check if any descendant of a node is interactive.
     * Used to decide whether a text-bearing parent is the right element to annotate,
     * or if its interactive child should be annotated instead.
     */
    const hasInteractiveDescendant = (node) => {
        for (const child of (node.children || [])) {
            if (isInteractiveElement(child)) return true
            if (hasInteractiveDescendant(child)) return true
        }
        return false
    }

    /**
     * Determines if a node should be included as an annotated element.
     * Rules:
     * 1. Interactive elements are always included
     * 2. Elements with direct text and no interactive descendants are included (deepest text container)
     * 3. The body element is always included (for meta info)
     * 4. Synthetic elements (option) are always included
     */
    const shouldAnnotateElement = (node) => {
        const tag = node.tagName.toLowerCase()

        // Always include body for metadata
        if (tag === 'body') return true

        // Always include synthetic elements
        if (isSynthetic(node)) return true

        // Always include interactive elements
        if (isInteractiveElement(node)) return true

        // Include elements with direct text that don't have interactive descendants
        // (these are the deepest meaningful text nodes like headings, paragraphs, spans with text)
        if (hasDirectText(node) && !hasInteractiveDescendant(node)) return true

        return false
    }

    const getNodeText = (node) => {
        switch (node.tagName.toLowerCase()) {
            case 'input':
                return node.value || node.placeholder || node.ariaLabel || ''

            case 'select':
                return Array.from(node.selectedOptions).map((option) => option.text).join(', ')

            default:
                const childNodes = [...(node.childNodes || [])].filter(node => node.nodeType === Node.TEXT_NODE)
                return childNodes.map(node => node.textContent.replace('\n', '').replace('\t', '')).join('')
        }
    }

    const getIndexInParent = (node) => {
        if (!node.parentElement) return -1;

        const siblings = Array.from(node.parentElement.children);
        return siblings.indexOf(node);
    }

    const getSyntheticNodeBounds = (node) => {
        // If the node is synthetic, we return bounds in a special coordinate space that doesn't interfere
        // with the rest of the DOM. We do this by adding 100000 offset to the x and y coordinates.

        const idx = getIndexInParent(node);

        const width = 100;
        const height = 20;

        const offset = 100000;

        const x = offset;
        const y = offset + (idx * height);

        const l = x;
        const t = y;
        const r = x + width;
        const b = y + height;

        return `[${Math.round(l)},${Math.round(t)}][${Math.round(r)},${Math.round(b)}]`
    }

    const getNodeBounds = (node) => {
        if (isSynthetic(node)) {
            return getSyntheticNodeBounds(node);
        }

        const rect = node.getBoundingClientRect()
        const vpx = maestro.viewportX;
        const vpy = maestro.viewportY;
        const vpw = maestro.viewportWidth || window.innerWidth;
        const vph = maestro.viewportHeight || window.innerHeight;

        const scaleX = vpw / window.innerWidth;
        const scaleY = vph / window.innerHeight;
        const l = rect.x * scaleX + vpx;
        const t = rect.y * scaleY + vpy;
        const r = (rect.x + rect.width) * scaleX + vpx;
        const b = (rect.y + rect.height) * scaleY + vpy;

        return `[${Math.round(l)},${Math.round(t)}][${Math.round(r)},${Math.round(b)}]`
    }

    const isDocumentLoading = () => document.readyState !== 'complete'

    /**
     * Traverse the DOM tree but only emit nodes that pass the shouldAnnotateElement check.
     * Non-annotated nodes are still traversed for their children, but their children
     * get "promoted" up to the parent's children list (flattened).
     */
    const traverse = (node, includeChildren = true) => {
      if (!node || isInvalidTag(node)) return null

      // Gather annotated children from all descendants
      const annotatedChildren = []
      if (includeChildren) {
        for (const child of (node.children || [])) {
          const result = traverse(child)
          if (result) {
            if (result._promoted) {
              // This child was not annotated, but its children were — promote them
              annotatedChildren.push(...result.children)
            } else {
              annotatedChildren.push(result)
            }
          }
        }
      }

      // If this is an <option> element, we only want to include it if the parent <select> element is focused.
      if (node.tagName.toLowerCase() === 'option' && !node.parentElement.matches(':focus-within')) {
        return null;
      }

      // Check if this node should be annotated
      if (!shouldAnnotateElement(node)) {
        // Not annotated — return a wrapper so children get promoted to the parent
        if (annotatedChildren.length > 0) {
          return { _promoted: true, children: annotatedChildren }
        }
        return null
      }

      const attributes = {
          text: getNodeText(node),
          bounds: getNodeBounds(node),
      }

      if (!!node.id || !!node.ariaLabel || !!node.name || !!node.title || !!node.htmlFor || !!node.attributes['data-testid']) {
        const title = typeof node.title === 'string' ? node.title : null
        attributes['resource-id'] = node.id || node.ariaLabel || node.name || title || node.htmlFor || node.attributes['data-testid']?.value
      }

      if (node.tagName.toLowerCase() === 'body') {
        attributes['is-loading'] = isDocumentLoading()
      }

      if (node.selected) {
        attributes['selected'] = true
      }

      if (isSynthetic(node)) {
        attributes['synthetic'] = true
        attributes['ignoreBoundsFiltering'] = true
      }

      return {
        attributes,
        children: annotatedChildren,
      }
    }

    // -------------- Public API --------------
    maestro.viewportX = 0;
    maestro.viewportY = 0;
    maestro.viewportWidth = 0;
    maestro.viewportHeight = 0;

    maestro.getContentDescription = () => {
        return traverse(document.body)
    }

    maestro.queryCss = (selector) => {
        // Returns a list of matching elements for the given CSS selector.
        // Does not include children of discovered elements.
        const elements = document.querySelectorAll(selector);

        return Array.from(elements).map(el => {
            return traverse(el, false);
        });
    }

    maestro.tapOnSyntheticElement = (x, y) => {
        // This function is used to tap on synthetic elements like <option> that do not have a visual representation.
        // It will return the bounds of the synthetic element in a special coordinate space.

        const syntheticElements = Array.from(document.querySelectorAll('option'));
        if (syntheticElements.length === 0) {
            throw new Error('No synthetic elements found');
        }

        for (const option of syntheticElements) {
            const bounds = getSyntheticNodeBounds(option);
            const [left, top] = bounds.match(/\d+/g).map(Number);
            const [right, bottom] = bounds.match(/\d+/g).slice(2).map(Number);

            if (x >= left && x <= right && y >= top && y <= bottom) {
                const select = option.parentElement;
                option.selected = true;

                // Without this, browser will not update the select element's value.
                select.dispatchEvent(new Event("change", { bubbles: true }));

                // This is needed to hide the <select> dropdown after selection.
                select.blur();

                return;
            }
        }
    }

    // https://stackoverflow.com/a/5178132
    maestro.createXPathFromElement = (domElement) => {
        var allNodes = document.getElementsByTagName('*');
        for (var segs = []; domElement && domElement.nodeType == 1; domElement = domElement.parentNode)
        {
            if (domElement.hasAttribute('id')) {
                    var uniqueIdCount = 0;
                    for (var n=0;n < allNodes.length;n++) {
                        if (allNodes[n].hasAttribute('id') && allNodes[n].id == domElement.id) uniqueIdCount++;
                        if (uniqueIdCount > 1) break;
                    }
                    if ( uniqueIdCount == 1) {
                        segs.unshift('id("' + domElement.getAttribute('id') + '")');
                        return segs.join('/');
                    } else {
                        segs.unshift(domElement.localName.toLowerCase() + '[@id="' + domElement.getAttribute('id') + '"]');
                    }
            } else if (domElement.hasAttribute('class')) {
                segs.unshift(domElement.localName.toLowerCase() + '[@class="' + domElement.getAttribute('class') + '"]');
            } else {
                for (i = 1, sib = domElement.previousSibling; sib; sib = sib.previousSibling) {
                    if (sib.localName == domElement.localName)  i++; }
                    segs.unshift(domElement.localName.toLowerCase() + '[' + i + ']');
            }
        }
        return segs.length ? '/' + segs.join('/') : null;
    }

    // -------------- Flutter Web Scrolling Support --------------
    
    maestro.isFlutterApp = () => {
        // Detect if this is a Flutter web app by checking for Flutter-specific elements
        const flutterView = document.querySelector('flutter-view');
        const glassPane = document.querySelector('flt-glass-pane');
        const fltRenderer = document.querySelector('[flt-renderer]');
        
        const isFlutter = !!(flutterView || glassPane || fltRenderer);
        
        return isFlutter;
    }

    maestro.smoothScrollFlutterByDelta = (totalDeltaX, totalDeltaY, durationMs = 500) => {
        // Core smooth animated scrolling for Flutter web using explicit delta values
        return new Promise((resolve) => {
            const target = document.querySelector('flutter-view') || 
                          document.querySelector('flt-glass-pane');
            
            if (!target) {
                console.error('[Maestro] Flutter root element not found');
                resolve(false);
                return;
            }

            const duration = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 500;
            const x = window.innerWidth / 2;
            const y = window.innerHeight / 2;
            const start = performance.now();
            let lastX = 0;
            let lastY = 0;
            
            function animate(now) {
                const progress = Math.min((now - start) / duration, 1);
                
                // Cubic ease-in-out for natural animation
                const eased = progress < 0.5 
                    ? 4 * progress * progress * progress 
                    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
                
                const nextX = eased * totalDeltaX;
                const nextY = eased * totalDeltaY;
                const deltaX = nextX - lastX;
                const deltaY = nextY - lastY;
                lastX = nextX;
                lastY = nextY;
                
                if (Math.abs(deltaX) > 0.01 || Math.abs(deltaY) > 0.01) {
                    target.dispatchEvent(new MouseEvent('mouseover', {
                        clientX: x,
                        clientY: y,
                        bubbles: true
                    }));
                    target.dispatchEvent(new MouseEvent('mousemove', {
                        clientX: x,
                        clientY: y,
                        bubbles: true
                    }));
                    target.dispatchEvent(new WheelEvent('wheel', {
                        deltaX: deltaX,
                        deltaY: deltaY,
                        deltaMode: 0,
                        clientX: x,
                        clientY: y,
                        bubbles: true,
                        cancelable: true
                    }));
                }
                
                if (progress < 1) {
                    requestAnimationFrame(animate);
                } else {
                    // Animation complete, wait for Flutter to update DOM
                    setTimeout(() => resolve(true), 100);
                }
            }
            
            requestAnimationFrame(animate);
        });
    };

    maestro.smoothScrollFlutter = (direction, durationMs = 500) => {
        // Direction-based scrolling - converts direction to deltas and delegates to smoothScrollFlutterByDelta
        const normalizedDirection = (direction || 'UP').toString().toUpperCase();
        const isVertical = normalizedDirection === 'UP' || normalizedDirection === 'DOWN';
        const isHorizontal = normalizedDirection === 'LEFT' || normalizedDirection === 'RIGHT';
        
        if (!isVertical && !isHorizontal) {
            console.error('[Maestro] Unsupported Flutter scroll direction:', direction);
            return Promise.resolve(false);
        }

        const duration = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 500;
        const distance = Math.max(1, Math.round(duration * 2));
        const totalX = normalizedDirection === 'LEFT' ? distance :
            normalizedDirection === 'RIGHT' ? -distance : 0;
        const totalY = normalizedDirection === 'UP' ? distance :
            normalizedDirection === 'DOWN' ? -distance : 0;
        
        return maestro.smoothScrollFlutterByDelta(totalX, totalY, durationMs);
    };
}( window.maestro = window.maestro || {} ));
