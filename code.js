// HTML to Figma Importer — code.js
// Full HTML→Figma conversion: flex layout, SVG vectors, images, pseudo-elements,
// rich text, gradients, shadows, transforms, backdrop blur, etc.

figma.showUI(__html__, { width: 360, height: 560, title: 'HTML → Figma Importer' });

figma.ui.onmessage = async function(msg) {
  if (msg.type !== 'import') return;

  try {
    // ── Multi-page mode ──────────────────────────────────────────
    if (msg.multiPage && msg.pages && msg.pages.length > 0) {
      var allFontStyles = { 'Regular': 1, 'Bold': 1 };
      msg.pages.forEach(function(page) {
        (page.elements || []).forEach(function(el) {
          if (el.text || (el.richSegments && el.richSegments.length)) {
            allFontStyles[getFontStyle(el.fontWeight)] = 1;
            if (el.richSegments) {
              el.richSegments.forEach(function(seg) {
                allFontStyles[getFontStyle(seg.fontWeight)] = 1;
                if (seg.fontStyle === 'italic') allFontStyles[getFontStyle(seg.fontWeight) + ' Italic'] = 1;
              });
            }
          }
        });
      });
      for (var fs in allFontStyles) {
        try { await figma.loadFontAsync({ family: 'Inter', style: fs }); } catch(e) {}
      }

      var frames = new Array(msg.pages.length);
      var totalCreated = 0;
      var spacing = 60;
      var totalW = msg.pages.reduce(function(s, p) { return s + (p.width || 1280) + spacing; }, -spacing);
      var maxH = msg.pages.reduce(function(m, p) { return Math.max(m, p.height || 720); }, 0);
      var startX = Math.round(figma.viewport.center.x - totalW / 2);
      var startY = Math.round(figma.viewport.center.y - maxH / 2);

      // Pre-calculate X positions (left→right = pages[0]→pages[N])
      var xPositions = [];
      var curX = startX;
      for (var pi = 0; pi < msg.pages.length; pi++) {
        xPositions.push(curX);
        curX += (msg.pages[pi].width || 1280) + spacing;
      }

      // Create in reverse order so pages[0] is last-created → top of layers panel
      for (var pi = msg.pages.length - 1; pi >= 0; pi--) {
        var page = msg.pages[pi];
        var W = page.width || 1280;
        var H = page.height || 720;
        var frame = figma.createFrame();
        frame.name = page.name || ('Screen ' + (pi + 1));
        frame.resize(W, H);
        frame.x = xPositions[pi];
        frame.y = startY;
        frame.clipsContent = true;
        frame.fills = page.bg
          ? [solidColor(page.bg)]
          : [{ type: 'SOLID', color: { r: 0.07, g: 0.07, b: 0.11 }, opacity: 1 }];
        totalCreated += await buildFrameElements(frame, page.elements || []);
        frames[pi] = frame;
      }

      figma.currentPage.selection = frames;
      figma.viewport.scrollAndZoomIntoView(frames);
      figma.ui.postMessage({ type: 'done', count: totalCreated });
      return;
    }

    // ── Single-page mode ─────────────────────────────────────────
    var W = msg.width  || 1440;
    var H = msg.height || 900;
    var elements = msg.elements || [];

    if (elements.length === 0) {
      figma.ui.postMessage({ type: 'error', message: '没有解析到可导入的元素' });
      return;
    }

    // ── Preload fonts ────────────────────────────────────────────
    var fontStyles = { 'Regular': 1, 'Bold': 1 };
    elements.forEach(function(el) {
      if (el.text || (el.richSegments && el.richSegments.length)) {
        fontStyles[getFontStyle(el.fontWeight)] = 1;
        if (el.richSegments) {
          el.richSegments.forEach(function(seg) {
            fontStyles[getFontStyle(seg.fontWeight)] = 1;
            if (seg.fontStyle === 'italic') {
              fontStyles[getFontStyle(seg.fontWeight) + ' Italic'] = 1;
            }
          });
        }
      }
    });
    for (var style in fontStyles) {
      try { await figma.loadFontAsync({ family: 'Inter', style: style }); } catch(e) {}
    }

    // ── Root frame ───────────────────────────────────────────────
    var root = figma.createFrame();
    root.name = 'HTML Import';
    root.resize(W, H);
    root.x = Math.round(figma.viewport.center.x - W / 2);
    root.y = Math.round(figma.viewport.center.y - H / 2);
    root.clipsContent = true;
    root.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }];

    var created = await buildFrameElements(root, elements);

    // ── Done ──────────────────────────────────────────────────────
    figma.currentPage.selection = [root];
    figma.viewport.scrollAndZoomIntoView([root]);
    figma.ui.postMessage({ type: 'done', count: created });

  } catch(err) {
    figma.ui.postMessage({ type: 'error', message: err.message || String(err) });
  }
};

// ══════════════════════════════════════════════════════════════════
// ██  Handle absolute positioning in auto-layout parents          ██
// ══════════════════════════════════════════════════════════════════

function applyAbsolutePositioning(node, el, parentNode, relX, relY) {
  if ((el.position === 'absolute' || el.position === 'fixed') &&
      parentNode.type === 'FRAME' && parentNode.layoutMode &&
      parentNode.layoutMode !== 'NONE') {
    try {
      node.layoutPositioning = 'ABSOLUTE';
      node.x = Math.round(relX);
      node.y = Math.round(relY);
    } catch(e) {}
  }
}

// ══════════════════════════════════════════════════════════════════
// ██  Build elements inside a frame (shared: single + multi-page) ██
// ══════════════════════════════════════════════════════════════════

async function buildFrameElements(frame, elements) {
  // Override background if body element has one (single-page)
  for (var bi = 0; bi < elements.length; bi++) {
    if (elements[bi].tag === 'body' && elements[bi].bg) {
      frame.fills = [solidColor(elements[bi].bg)];
      break;
    }
  }

  var nodeMap = {};
  var created = 0;

  for (var i = 0; i < elements.length; i++) {
    var el = elements[i];
    if (el.tag === 'html') continue;

    // Map body to frame root
    if (el.tag === 'body') {
      nodeMap[i] = frame;
      if (el.isFlex) applyAutoLayout(frame, el);
      continue;
    }

    // ── Find parent Figma node ─────────────────────────────
    var parentNode = frame;
    var parentEl = null;
    if (el.parentIndex !== undefined && el.parentIndex !== null) {
      var pidx = el.parentIndex;
      while (pidx !== undefined && pidx !== null) {
        if (nodeMap[pidx]) {
          parentNode = nodeMap[pidx];
          parentEl = elements[pidx];
          break;
        }
        pidx = elements[pidx] ? elements[pidx].parentIndex : null;
      }
    }

    // ── Compute parent-relative coordinates ────────────────
    var relX = el.x;
    var relY = el.y;
    if (parentEl) {
      relX = el.x - parentEl.x;
      relY = el.y - parentEl.y;
    }

    var node;

    // ══════════════════════════════════════════════════════════
    // ── SVG → createNodeFromSvg ─────────────────────────────
    // ══════════════════════════════════════════════════════════
    if (el.tag === 'svg' && el.svgString) {
      try {
        node = figma.createNodeFromSvg(el.svgString);
        node.name = 'svg' + (el.className ? '.' + el.className.split(' ')[0] : '');
        node.x = Math.round(relX);
        node.y = Math.round(relY);
        if (el.width > 0 && el.height > 0) {
          node.resize(el.width, el.height);
        }
        node.opacity = el.opacity !== undefined ? el.opacity : 1;
        parentNode.appendChild(node);
        applyAbsolutePositioning(node, el, parentNode, relX, relY);
        nodeMap[i] = node;
        created++;
        continue;
      } catch(e) {
        // Fallback to placeholder
        node = figma.createRectangle();
        node.name = 'svg (fallback)';
        node.resize(Math.max(1, el.width), Math.max(1, el.height));
        node.x = Math.round(relX); node.y = Math.round(relY);
        node.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.88, b: 0.95 }, opacity: 0.5 }];
        node.strokes = [{ type: 'SOLID', color: { r: 0.6, g: 0.65, b: 0.8 }, opacity: 0.8 }];
        node.strokeWeight = 1; node.dashPattern = [4, 4];
        parentNode.appendChild(node);
        applyAbsolutePositioning(node, el, parentNode, relX, relY);
        nodeMap[i] = node; created++;
        continue;
      }
    }

    // ══════════════════════════════════════════════════════════
    // ── Image with actual data ──────────────────────────────
    // ══════════════════════════════════════════════════════════
    if (el.tag === 'img') {
      var imgW = Math.max(1, el.width);
      var imgH = Math.max(1, el.height);
      node = figma.createRectangle();
      node.name = el.imgAlt || (el.imgSrc ? el.imgSrc.split('/').pop().slice(0, 30) : 'img');
      node.resize(imgW, imgH);
      node.x = Math.round(relX); node.y = Math.round(relY);
      applyBorderRadius(node, el);
      node.opacity = el.opacity !== undefined ? el.opacity : 1;

      if (el.imgData) {
        try {
          var bytes = base64ToBytes(el.imgData);
          var img = figma.createImage(bytes);
          node.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: img.hash }];
        } catch(e) {
          node.fills = [{ type: 'SOLID', color: { r: 0.92, g: 0.92, b: 0.94 }, opacity: 1 }];
        }
      } else {
        // Placeholder with border
        node.fills = [{ type: 'SOLID', color: { r: 0.95, g: 0.95, b: 0.96 }, opacity: 1 }];
        node.strokes = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.87 }, opacity: 1 }];
        node.strokeWeight = 1; node.dashPattern = [4, 4];
      }
      parentNode.appendChild(node);
      applyAbsolutePositioning(node, el, parentNode, relX, relY);
      nodeMap[i] = node; created++;
      continue;
    }

    // ══════════════════════════════════════════════════════════
    // ── <hr> → line ─────────────────────────────────────────
    // ══════════════════════════════════════════════════════════
    if (el.tag === 'hr') {
      node = figma.createLine();
      node.name = 'hr';
      node.x = Math.round(relX); node.y = Math.round(relY);
      node.resize(Math.max(1, el.width), 0);
      node.strokes = [solidColor(el.bg || { r: 0.8, g: 0.8, b: 0.8, a: 1 })];
      node.strokeWeight = Math.max(1, el.height);
      node.fills = [];
      parentNode.appendChild(node);
      applyAbsolutePositioning(node, el, parentNode, relX, relY);
      nodeMap[i] = node; created++;
      continue;
    }

    // ══════════════════════════════════════════════════════════
    // ── <video> / <iframe> → placeholder ────────────────────
    // ══════════════════════════════════════════════════════════
    if (el.tag === 'video' || el.tag === 'iframe') {
      node = figma.createFrame();
      node.name = el.tag + (el.id ? '#' + el.id : '');
      node.resize(Math.max(1, el.width), Math.max(1, el.height));
      node.x = Math.round(relX); node.y = Math.round(relY);
      node.fills = [{ type: 'SOLID', color: { r: 0.12, g: 0.12, b: 0.14 }, opacity: 1 }];
      applyBorderRadius(node, el);
      parentNode.appendChild(node);
      applyAbsolutePositioning(node, el, parentNode, relX, relY);
      nodeMap[i] = node; created++;
      continue;
    }

    // ══════════════════════════════════════════════════════════
    // ── Form fields ─────────────────────────────────────────
    // ══════════════════════════════════════════════════════════
    if (el.tag === 'input' || el.tag === 'select' || el.tag === 'textarea') {
      node = figma.createFrame();
      node.name = el.tag + (el.inputType ? ' [' + el.inputType + ']' : '');
      node.resize(Math.max(1, el.width), Math.max(1, el.height));
      node.x = Math.round(relX); node.y = Math.round(relY);
      applyBorderRadius(node, el);
      node.fills = el.bg ? [solidColor(el.bg)] : [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }];
      if (el.borderColor) {
        node.strokes = [solidColor(el.borderColor)];
        node.strokeWeight = el.borderWidth || 1;
      } else {
        node.strokes = [{ type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8 }, opacity: 1 }];
        node.strokeWeight = 1;
      }
      applyEffects(node, el);
      parentNode.appendChild(node);
      applyAbsolutePositioning(node, el, parentNode, relX, relY);

      var inputText = el.text || el.placeholder || '';
      if (inputText) {
        var itColor = el.placeholder && !el.text ? { r: 0.6, g: 0.6, b: 0.6, a: 0.7 } : (el.color || { r: 0.2, g: 0.2, b: 0.2, a: 1 });
        await addSimpleText(node, inputText, el.padL || 8, 0, el.fontSize, 'Regular', itColor, el.width - (el.padL || 8) - (el.padR || 8), 'VCENTER', el.height);
      }
      nodeMap[i] = node; created++;
      continue;
    }

    // ══════════════════════════════════════════════════════════
    // ── Decide: text node vs frame vs rectangle ─────────────
    // ══════════════════════════════════════════════════════════
    var hasBackground = el.bg && el.bg.a > 0;
    var hasText = (el.text && el.text.trim()) || (el.richSegments && el.richSegments.length > 0);
    var hasBorder = el.borderColor && el.borderWidth > 0;
    var hasEffects = el.boxShadows || el.gradient || el.backdropBlur > 0;
    var isContainer = el.hasChildren || el.pseudoBefore || el.pseudoAfter;

    // ── Pure text node (no bg, no border, no children) ─────
    if (hasText && !hasBackground && !hasBorder && !hasEffects && !isContainer && !el.gradient && !el.bgImageUrl) {
      node = await createTextNode(el, relX, relY);
      if (node) {
        parentNode.appendChild(node);
        applyAbsolutePositioning(node, el, parentNode, relX, relY);
        nodeMap[i] = node; created++;
      }
      continue;
    }

    // ── Frame (has children or text inside) or Rectangle (leaf) ──
    if (isContainer || hasText) {
      node = figma.createFrame();
      node.clipsContent = el.clipsContent || false;
    } else {
      node = figma.createRectangle();
    }

    node.name = buildNodeName(el);
    node.resize(Math.max(1, el.width), Math.max(1, el.height));
    node.x = Math.round(relX);
    node.y = Math.round(relY);

    // Background
    if (el.gradient) {
      var gfill = buildGradient(el.gradient);
      if (gfill) node.fills = [gfill];
      else if (hasBackground) node.fills = [solidColor(el.bg)];
      else node.fills = [];
    } else if (hasBackground) {
      node.fills = [solidColor(el.bg)];
    } else {
      node.fills = [];
    }

    // Border radius
    applyBorderRadius(node, el);

    // Border
    if (hasBorder) {
      node.strokes = [solidColor(el.borderColor)];
      node.strokeWeight = el.borderWidth;
      if (el.borderStyle === 'dashed') node.dashPattern = [6, 4];
      else if (el.borderStyle === 'dotted') node.dashPattern = [2, 2];
    }

    // Opacity
    if (el.opacity !== undefined && el.opacity < 1) node.opacity = el.opacity;

    // Rotation
    if (el.rotation && el.rotation !== 0) node.rotation = -el.rotation;  // CSS rotates CW, Figma CCW

    // Effects (shadows, backdrop blur)
    applyEffects(node, el);

    // ── Flex → Auto Layout ─────────────────────────────────
    if (el.isFlex && node.type === 'FRAME') {
      applyAutoLayout(node, el);
    }

    parentNode.appendChild(node);
    applyAbsolutePositioning(node, el, parentNode, relX, relY);

    // ── Pseudo ::before ────────────────────────────────────
    if (el.pseudoBefore && node.type === 'FRAME') {
      await addPseudoElement(node, el.pseudoBefore, 'before');
    }

    // ── List marker ────────────────────────────────────────
    if (el.listMarker && node.type === 'FRAME') {
      await addSimpleText(node, el.listMarker, 0, el.padT || 0, el.fontSize, 'Regular', el.color || { r: 0.2, g: 0.2, b: 0.2, a: 1 }, 20, null, null);
    }

    // ── Text / Rich text inside frame ──────────────────────
    if (hasText && node.type === 'FRAME') {
      if (el.richSegments && el.richSegments.length > 0) {
        await addRichText(node, el);
      } else if (el.text) {
        var tx = el.padL || 0;
        var ty = el.padT || 0;
        var maxW = el.width - tx - (el.padR || 0);
        var ts = getFontStyle(el.fontWeight);
        await addSimpleText(node, el.text, tx, ty, el.fontSize, ts,
          el.color || { r: 0, g: 0, b: 0, a: 1 }, maxW, null, null,
          el.textAlign, el.lineHeight, el.letterSpacing, el.textDecoration, el.textShadows, el.textGradient);
      }
    }

    // ── Pseudo ::after ─────────────────────────────────────
    if (el.pseudoAfter && node.type === 'FRAME') {
      await addPseudoElement(node, el.pseudoAfter, 'after');
    }

    nodeMap[i] = node;
    created++;
  }

  return created;
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Solid Color Fill                                    ██
// ══════════════════════════════════════════════════════════════════

function solidColor(c) {
  if (!c) return { type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1 };
  return { type: 'SOLID', color: { r: c.r || 0, g: c.g || 0, b: c.b || 0 }, opacity: c.a !== undefined ? c.a : 1 };
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Font Style                                          ██
// ══════════════════════════════════════════════════════════════════

function getFontStyle(fw) {
  if (fw === 'bold') return 'Bold';
  if (fw === 'normal' || fw === 'lighter') return 'Regular';
  var w = parseInt(fw) || 400;
  if (w >= 700) return 'Bold';
  if (w >= 600) return 'Semi Bold';
  if (w >= 500) return 'Medium';
  return 'Regular';
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Text Align                                          ██
// ══════════════════════════════════════════════════════════════════

function mapTextAlign(ta) {
  if (ta === 'center') return 'CENTER';
  if (ta === 'right' || ta === 'end') return 'RIGHT';
  if (ta === 'justify') return 'JUSTIFIED';
  return 'LEFT';
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Node Name                                           ██
// ══════════════════════════════════════════════════════════════════

function buildNodeName(el) {
  var name = el.tag;
  if (el.id) name += '#' + el.id;
  else if (el.className) name += '.' + el.className.split(' ')[0];
  else if (el.text) name += ': ' + el.text.slice(0, 20);
  return name;
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Border Radius                                       ██
// ══════════════════════════════════════════════════════════════════

function applyBorderRadius(node, el) {
  if (el.borderRadiusTL !== undefined) {
    node.topLeftRadius = el.borderRadiusTL || 0;
    node.topRightRadius = el.borderRadiusTR || 0;
    node.bottomLeftRadius = el.borderRadiusBL || 0;
    node.bottomRightRadius = el.borderRadiusBR || 0;
  }
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Effects (shadows, backdrop blur)                    ██
// ══════════════════════════════════════════════════════════════════

function applyEffects(node, el) {
  var effects = [];

  // Box shadows (multiple)
  if (el.boxShadows) {
    for (var s = 0; s < el.boxShadows.length; s++) {
      var sh = el.boxShadows[s];
      effects.push({
        type: sh.type || 'DROP_SHADOW',
        color: { r: sh.r || 0, g: sh.g || 0, b: sh.b || 0, a: sh.a || 0.25 },
        offset: { x: sh.offsetX || 0, y: sh.offsetY || 0 },
        radius: sh.blur || 0,
        spread: sh.spread || 0,
        visible: true,
        blendMode: 'NORMAL'
      });
    }
  }

  // Backdrop blur
  if (el.backdropBlur > 0) {
    effects.push({
      type: 'BACKGROUND_BLUR',
      radius: el.backdropBlur,
      visible: true
    });
  }

  if (effects.length > 0) node.effects = effects;
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Gradient                                            ██
// ══════════════════════════════════════════════════════════════════

function buildGradient(g) {
  if (!g || !g.stops || g.stops.length < 2) return null;
  var stops = g.stops.map(function(s) {
    return {
      position: s.position !== undefined ? s.position : 0,
      color: { r: s.r || 0, g: s.g || 0, b: s.b || 0, a: s.a !== undefined ? s.a : 1 }
    };
  });

  if (g.type === 'radial') {
    return {
      type: 'GRADIENT_RADIAL',
      gradientTransform: [[0.5, 0, 0.25], [0, 0.5, 0.25]],
      gradientStops: stops
    };
  }

  // Linear
  var angle = ((g.angle || 180) - 90) * Math.PI / 180;
  var cx = 0.5, cy = 0.5;
  var len = 0.5;
  return {
    type: 'GRADIENT_LINEAR',
    gradientTransform: [
      [Math.cos(angle) * len * 2, -Math.sin(angle) * len * 2, cx - Math.cos(angle) * len + Math.sin(angle) * len],
      [Math.sin(angle) * len * 2,  Math.cos(angle) * len * 2, cy - Math.sin(angle) * len - Math.cos(angle) * len]
    ],
    gradientStops: stops
  };
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Auto Layout (Flexbox → Figma)                      ██
// ══════════════════════════════════════════════════════════════════

function applyAutoLayout(frame, el) {
  // Direction
  frame.layoutMode = (el.flexDir === 'column' || el.flexDir === 'column-reverse') ? 'VERTICAL' : 'HORIZONTAL';

  // Main axis (justify-content)
  var jc = el.justifyContent || 'flex-start';
  if (jc === 'center') frame.primaryAxisAlignItems = 'CENTER';
  else if (jc === 'flex-end' || jc === 'end') frame.primaryAxisAlignItems = 'MAX';
  else if (jc === 'space-between') frame.primaryAxisAlignItems = 'SPACE_BETWEEN';
  else frame.primaryAxisAlignItems = 'MIN';

  // Cross axis (align-items)
  var ai = el.alignItems || 'stretch';
  if (ai === 'center') frame.counterAxisAlignItems = 'CENTER';
  else if (ai === 'flex-end' || ai === 'end') frame.counterAxisAlignItems = 'MAX';
  else if (ai === 'baseline') frame.counterAxisAlignItems = 'BASELINE';
  else frame.counterAxisAlignItems = 'MIN';

  // Gap
  if (el.flexGap > 0) frame.itemSpacing = el.flexGap;

  // Padding
  if (el.padT > 0) frame.paddingTop = Math.round(el.padT);
  if (el.padR > 0) frame.paddingRight = Math.round(el.padR);
  if (el.padB > 0) frame.paddingBottom = Math.round(el.padB);
  if (el.padL > 0) frame.paddingLeft = Math.round(el.padL);

  // Wrap
  if (el.flexWrap === 'wrap') {
    frame.layoutWrap = 'WRAP';
  }

  // Sizing: fixed size to preserve HTML dimensions
  frame.primaryAxisSizingMode = 'FIXED';
  frame.counterAxisSizingMode = 'FIXED';
}

// ══════════════════════════════════════════════════════════════════
// ██  Create text-only node                                       ██
// ══════════════════════════════════════════════════════════════════

async function createTextNode(el, x, y) {
  try {
    // Rich text
    if (el.richSegments && el.richSegments.length > 0) {
      return await createRichTextNode(el, x, y);
    }

    var fontStyle = getFontStyle(el.fontWeight);
    await figma.loadFontAsync({ family: 'Inter', style: fontStyle });

    var t = figma.createText();
    t.fontName = { family: 'Inter', style: fontStyle };
    t.characters = el.text;
    t.fontSize = el.fontSize || 14;

    // Apply gradient text fill if background-clip: text was used
    if (el.textGradient) {
      var gfill = buildGradient(el.textGradient);
      if (gfill) t.fills = [gfill];
      else t.fills = [solidColor(el.color || { r: 0, g: 0, b: 0, a: 1 })];
    } else {
      t.fills = [solidColor(el.color || { r: 0, g: 0, b: 0, a: 1 })];
    }

    t.textAlignHorizontal = mapTextAlign(el.textAlign);

    if (el.lineHeight && el.lineHeight > 0) t.lineHeight = { value: el.lineHeight, unit: 'PIXELS' };
    if (el.letterSpacing) t.letterSpacing = { value: el.letterSpacing, unit: 'PIXELS' };
    if (el.textDecoration === 'underline') t.textDecoration = 'UNDERLINE';
    else if (el.textDecoration === 'line-through') t.textDecoration = 'STRIKETHROUGH';

    // Determine if text should wrap:
    // - Has explicit line breaks → fixed width, auto height
    // - Multi-line (height > 2x fontSize) → likely wrapping paragraph → fixed width
    // - Otherwise → auto-size both to prevent wrapping due to font differences
    var hasLineBreaks = el.text.indexOf('\n') >= 0;
    var isMultiLine = el.height > (el.fontSize || 14) * 2.5;

    if (el.width > 0) {
      if (hasLineBreaks || isMultiLine) {
        t.resize(Math.max(1, el.width), Math.max(1, el.height || el.fontSize * 1.5));
        t.textAutoResize = 'HEIGHT';
      } else {
        t.textAutoResize = 'WIDTH_AND_HEIGHT';
      }
    }

    t.x = Math.round(x);
    t.y = Math.round(y);
    t.name = el.text.slice(0, 40);
    if (el.opacity !== undefined && el.opacity < 1) t.opacity = el.opacity;
    if (el.rotation && el.rotation !== 0) t.rotation = -el.rotation;

    // Text shadows (multiple)
    applyTextShadows(t, el.textShadows);

    return t;
  } catch(e) {
    return null;
  }
}

// ══════════════════════════════════════════════════════════════════
// ██  Create rich text node (mixed bold/italic/color spans)       ██
// ══════════════════════════════════════════════════════════════════

async function createRichTextNode(el, x, y) {
  var segments = el.richSegments;
  var fullText = segments.map(function(s) { return s.text; }).join('');
  if (!fullText.trim()) return null;

  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });

  var t = figma.createText();
  t.fontName = { family: 'Inter', style: 'Regular' };
  t.characters = fullText;
  t.fontSize = el.fontSize || 14;
  t.fills = [solidColor(el.color || { r: 0, g: 0, b: 0, a: 1 })];

  // Apply per-segment styles
  var offset = 0;
  for (var s = 0; s < segments.length; s++) {
    var seg = segments[s];
    var len = seg.text.length;
    if (len === 0) { continue; }

    var segStyle = getFontStyle(seg.fontWeight);
    if (seg.fontStyle === 'italic') {
      var italicStyle = segStyle + ' Italic';
      try { await figma.loadFontAsync({ family: 'Inter', style: italicStyle }); segStyle = italicStyle; } catch(e) {}
    }
    try { await figma.loadFontAsync({ family: 'Inter', style: segStyle }); } catch(e) { segStyle = 'Regular'; }

    t.setRangeFontName(offset, offset + len, { family: 'Inter', style: segStyle });
    if (seg.fontSize && seg.fontSize !== (el.fontSize || 14)) {
      t.setRangeFontSize(offset, offset + len, seg.fontSize);
    }
    if (seg.color) {
      t.setRangeFills(offset, offset + len, [solidColor(seg.color)]);
    }
    if (seg.textDecoration === 'underline') {
      t.setRangeTextDecoration(offset, offset + len, 'UNDERLINE');
    } else if (seg.textDecoration === 'line-through') {
      t.setRangeTextDecoration(offset, offset + len, 'STRIKETHROUGH');
    }
    offset += len;
  }

  // Apply gradient text fill if background-clip: text was used
  if (el.textGradient) {
    var gfill = buildGradient(el.textGradient);
    if (gfill) t.fills = [gfill];
  }

  t.textAlignHorizontal = mapTextAlign(el.textAlign);
  if (el.width > 0) {
    var hasBreaks = fullText.indexOf('\n') >= 0;
    var isMultiLine = el.height > (el.fontSize || 14) * 2.5;
    if (hasBreaks || isMultiLine) {
      t.resize(Math.max(1, el.width), Math.max(1, el.height || el.fontSize * 1.5));
      t.textAutoResize = 'HEIGHT';
    } else {
      t.textAutoResize = 'WIDTH_AND_HEIGHT';
    }
  }
  t.x = Math.round(x);
  t.y = Math.round(y);
  t.name = fullText.slice(0, 40);
  if (el.opacity !== undefined && el.opacity < 1) t.opacity = el.opacity;

  // Multiple text shadows
  applyTextShadows(t, el.textShadows);

  return t;
}

// ══════════════════════════════════════════════════════════════════
// ██  Add rich text inside a frame                                ██
// ══════════════════════════════════════════════════════════════════

async function addRichText(parent, el) {
  var segments = el.richSegments;
  var fullText = segments.map(function(s) { return s.text; }).join('');
  if (!fullText.trim()) return;

  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });

  var t = figma.createText();
  t.fontName = { family: 'Inter', style: 'Regular' };
  t.characters = fullText;
  t.fontSize = el.fontSize || 14;
  t.fills = [solidColor(el.color || { r: 0, g: 0, b: 0, a: 1 })];

  var offset = 0;
  for (var s = 0; s < segments.length; s++) {
    var seg = segments[s];
    var len = seg.text.length;
    if (len === 0) continue;

    var segStyle = getFontStyle(seg.fontWeight);
    if (seg.fontStyle === 'italic') {
      var italicStyle = segStyle + ' Italic';
      try { await figma.loadFontAsync({ family: 'Inter', style: italicStyle }); segStyle = italicStyle; } catch(e) {}
    }
    try { await figma.loadFontAsync({ family: 'Inter', style: segStyle }); } catch(e) { segStyle = 'Regular'; }

    t.setRangeFontName(offset, offset + len, { family: 'Inter', style: segStyle });
    if (seg.fontSize && seg.fontSize !== (el.fontSize || 14)) {
      t.setRangeFontSize(offset, offset + len, seg.fontSize);
    }
    if (seg.color) {
      t.setRangeFills(offset, offset + len, [solidColor(seg.color)]);
    }
    if (seg.textDecoration === 'underline') {
      t.setRangeTextDecoration(offset, offset + len, 'UNDERLINE');
    } else if (seg.textDecoration === 'line-through') {
      t.setRangeTextDecoration(offset, offset + len, 'STRIKETHROUGH');
    }
    offset += len;
  }

  // Apply gradient text fill if background-clip: text was used
  if (el.textGradient) {
    var gfill = buildGradient(el.textGradient);
    if (gfill) t.fills = [gfill];
  }

  t.textAlignHorizontal = mapTextAlign(el.textAlign);
  var px = el.padL || 0;
  var py = el.padT || 0;
  t.x = px; t.y = py;
  var maxW = el.width - px - (el.padR || 0);
  if (maxW > 0) {
    var hasBreaks = fullText.indexOf('\n') >= 0;
    var isMultiLine = (el.height - py * 2) > (el.fontSize || 14) * 2.5;
    if (hasBreaks || isMultiLine) {
      t.resize(Math.max(1, maxW), Math.max(1, el.height - py * 2));
      t.textAutoResize = 'HEIGHT';
    } else {
      t.textAutoResize = 'WIDTH_AND_HEIGHT';
    }
  }

  // Multiple text shadows
  applyTextShadows(t, el.textShadows);

  t.name = fullText.slice(0, 30);
  parent.appendChild(t);
}

// ══════════════════════════════════════════════════════════════════
// ██  Add simple text node                                        ██
// ══════════════════════════════════════════════════════════════════

async function addSimpleText(parent, content, x, y, size, style, fill, maxWidth, vAlign, parentHeight, textAlign, lineHeight, letterSpacing, textDecoration, textShadows, textGradient) {
  try {
    await figma.loadFontAsync({ family: 'Inter', style: style });
    var t = figma.createText();
    t.fontName = { family: 'Inter', style: style };
    t.characters = content;
    t.fontSize = size || 14;

    // Apply gradient text fill if background-clip: text was used
    if (textGradient) {
      var gfill = buildGradient(textGradient);
      if (gfill) t.fills = [gfill];
      else t.fills = [solidColor(fill)];
    } else {
      t.fills = [solidColor(fill)];
    }

    t.x = Math.round(x);

    if (maxWidth && maxWidth > 0) {
      var hasBreaks = content.indexOf('\n') >= 0;
      // Short single-line text: auto-size to prevent wrapping from font differences
      if (!hasBreaks && content.length < 30) {
        t.textAutoResize = 'WIDTH_AND_HEIGHT';
      } else {
        t.resize(Math.max(1, maxWidth), (size || 14) * 1.5);
        t.textAutoResize = 'HEIGHT';
      }
    }

    if (vAlign === 'VCENTER' && parentHeight) {
      t.y = Math.round((parentHeight - (size || 14)) / 2);
    } else {
      t.y = Math.round(y);
    }

    if (textAlign) t.textAlignHorizontal = mapTextAlign(textAlign);
    if (lineHeight && lineHeight > 0) t.lineHeight = { value: lineHeight, unit: 'PIXELS' };
    if (letterSpacing) t.letterSpacing = { value: letterSpacing, unit: 'PIXELS' };
    if (textDecoration === 'underline') t.textDecoration = 'UNDERLINE';
    else if (textDecoration === 'line-through') t.textDecoration = 'STRIKETHROUGH';

    // Multiple text shadows
    applyTextShadows(t, textShadows);

    t.name = content.slice(0, 30);
    parent.appendChild(t);
    return t;
  } catch(e) {
    return null;
  }
}

// ══════════════════════════════════════════════════════════════════
// ██  Helper: Apply multiple text shadows as effects              ██
// ══════════════════════════════════════════════════════════════════

function applyTextShadows(textNode, textShadows) {
  if (!textShadows || textShadows.length === 0) return;
  var effects = [];
  for (var i = 0; i < textShadows.length; i++) {
    var ts = textShadows[i];
    effects.push({
      type: 'DROP_SHADOW',
      color: { r: ts.r || 0, g: ts.g || 0, b: ts.b || 0, a: ts.a || 0.5 },
      offset: { x: ts.offsetX || 0, y: ts.offsetY || 0 },
      radius: ts.blur || 0,
      spread: 0, visible: true, blendMode: 'NORMAL'
    });
  }
  if (effects.length > 0) textNode.effects = effects;
}

// ══════════════════════════════════════════════════════════════════
// ██  Pseudo-element (::before / ::after)                         ██
// ══════════════════════════════════════════════════════════════════

async function addPseudoElement(parent, pseudo, position) {
  if (pseudo.text) {
    // Text pseudo-element
    var style = getFontStyle(pseudo.fontWeight);
    await addSimpleText(parent, pseudo.text, 0, 0, pseudo.fontSize, style,
      pseudo.color || { r: 0, g: 0, b: 0, a: 1 }, null, null, null);
  } else if (pseudo.width > 0 && pseudo.height > 0) {
    // Box pseudo-element (decorative)
    var rect = figma.createRectangle();
    rect.name = '::' + position;
    rect.resize(pseudo.width, pseudo.height);
    rect.x = 0; rect.y = 0;
    if (pseudo.bg) {
      rect.fills = [solidColor(pseudo.bg)];
    } else {
      rect.fills = [];
    }
    if (pseudo.borderRadius > 0) rect.cornerRadius = pseudo.borderRadius;
    parent.appendChild(rect);
  }
}

// ══════════════════════════════════════════════════════════════════
// ██  Base64 to Uint8Array                                        ██
// ══════════════════════════════════════════════════════════════════

function base64ToBytes(base64) {
  // Figma plugin sandbox has atob
  var binaryStr = atob(base64);
  var bytes = new Uint8Array(binaryStr.length);
  for (var i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}
