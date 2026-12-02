(function (root) {
  'use strict';

  function hasUsableText(text) {
    const words = text.match(/[\p{L}\p{N}]+/gu) || [];
    return words.length >= 8 && words.join('').length >= 64;
  }

  // Scans use large images. Plotted drawings can also have their lettering
  // converted to outlines, which appear as dense vector content.
  function hasDrawingContent({ fnArray, argsArray }, ops, pageArea) {
    let scale = 1;
    let imageArea = 0;
    let pathCommands = 0;
    const states = [];
    const areaScale = ([a, b, c, d]) => Math.abs(a * d - b * c);
    const addImage = (area) => {
      if (area >= pageArea * 0.02) imageArea += area;
    };

    for (let i = 0; i < fnArray.length; i++) {
      const args = argsArray[i];
      switch (fnArray[i]) {
        case ops.save:
          states.push(scale);
          break;
        case ops.restore:
        case ops.paintFormXObjectEnd:
          scale = states.pop() ?? 1;
          break;
        case ops.transform:
          scale *= areaScale(args);
          break;
        case ops.constructPath:
          pathCommands += args[0].length;
          break;
        case ops.paintFormXObjectBegin:
          states.push(scale);
          if (args[0]) scale *= areaScale(args[0]);
          break;
        case ops.paintImageXObject:
        case ops.paintInlineImageXObject:
          addImage(scale);
          break;
        case ops.paintImageXObjectRepeat: {
          const [, sx, sy, positions] = args;
          for (let j = 0; j < positions.length; j += 2) addImage(scale * Math.abs(sx * sy));
          break;
        }
        case ops.paintInlineImageXObjectGroup:
          for (const tile of args[1]) addImage(scale * areaScale(tile.transform));
          break;
      }
      if (imageArea >= pageArea * 0.5 || pathCommands >= 250) return true;
    }
    return false;
  }

  const api = { hasUsableText, hasDrawingContent };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HvacOcrPreflight = api;
})(globalThis);
