/* Controls bill of materials: typical devices per equipment type, checked against the drawings. */
(function (root) {
  'use strict';

  // Device names and the wording that shows one on a control diagram, points list or sequence.
  const devices = {
    controller: ['DDC controller', /\b(?:DDC|BACNET|UNIT|VAV|APPLICATION|MS\/TP)?\s*CONTROLLERS?\b/i],
    integration: ['Network integration', /\b(?:BACNET|MODBUS|LON(?:WORKS)?)\b|\bINTEGRAT(?:E|ION)\b/i],
    zoneTemp: ['Space temperature sensor', /\b(?:SPACE|ZONE|ROOM)\s+(?:TEMP(?:ERATURE)?\s+)?(?:SENSOR|STAT)|\bTHERMOSTAT\b/i],
    datSensor: ['Discharge air temperature sensor', /\b(?:DISCHARGE|SUPPLY|LEAVING)\s+AIR\s+TEMP|\b(?:DAT|SAT)\b/i],
    matSensor: ['Mixed air temperature sensor', /\bMIXED\s+AIR\s+TEMP|\bMAT\b/i],
    ratSensor: ['Return air temperature sensor', /\bRETURN\s+AIR\s+TEMP|\bRAT\b/i],
    staticSensor: ['Duct static pressure sensor', /\bDUCT\s+STATIC\b|\bSTATIC\s+PRESSURE\s+(?:SENSOR|TRANSMITTER)/i],
    filterDp: ['Filter differential pressure switch', /\bFILTER\s+(?:DP|D\.P\.|DIFFERENTIAL|STATUS|ALARM)/i],
    freezestat: ['Low limit thermostat', /\bFREEZE\s*STAT|\bLOW\s+(?:LIMIT|TEMP(?:ERATURE)?\s+LIMIT)\b/i],
    damperAct: ['Damper actuator', /\bDAMPERS?\b/i],
    valveAct: ['Control valve and actuator', /\bVALVES?\b/i],
    co2: ['CO2 sensor', /\bCO2\b|\bCARBON\s+DIOXIDE\b/i],
    humidity: ['Humidity sensor', /\bHUMIDITY\b|\bRH\s+SENSOR/i],
    startStop: ['Start/stop relay', /\bSTART\s*\/\s*STOP\b|\bINTERLOCK/i],
    status: ['Fan or pump status (current switch)', /\bCURRENT\s+(?:SWITCH|SENSOR|TRANSDUCER)|\b(?:FAN|PUMP|RUN)\s+STATUS\b/i],
    waterTemp: ['Water temperature sensor', /\b(?:CHWS|CHWR|HWS|HWR|CWS|CWR)\b|\b(?:SUPPLY|RETURN)\s+WATER\s+TEMP/i],
    flow: ['Flow switch or meter', /\bFLOW\s+(?:SWITCH|METER|STATION)|\bAIRFLOW\s+(?:STATION|MEASURING)/i],
    smoke: ['Duct smoke detector', /\bSMOKE\s+DETECTOR|\bDUCT\s+DETECTOR/i]
  };
  // A controller line that says BACnet is the controller, not a separate integration.
  const implied = { controller: ['integration'] };

  const airTerminal = { controller: 1, zoneTemp: 1, datSensor: 1, valveAct: 1 };
  const fan = { startStop: 1, status: 1 };
  const outdoorAir = { controller: 1, datSensor: 1, filterDp: 1, damperAct: 2, status: 1 };
  const typical = {
    AHU: { controller: 1, datSensor: 1, matSensor: 1, ratSensor: 1, staticSensor: 1, filterDp: 1, freezestat: 1, damperAct: 2, valveAct: 1, status: 1 },
    RTU: { integration: 1, zoneTemp: 1, datSensor: 1, filterDp: 1 },
    VAV: airTerminal, VAVRH: airTerminal, VVRH: airTerminal, VVR: airTerminal, CAV: airTerminal,
    FPB: { ...airTerminal, startStop: 1, status: 1 },
    FPVAV: { ...airTerminal, startStop: 1, status: 1 },
    FCU: { controller: 1, zoneTemp: 1, valveAct: 1, startStop: 1 },
    EF: fan, SF: fan, RF: fan,
    HRV: outdoorAir, ERV: outdoorAir, DOAS: outdoorAir, MAU: outdoorAir,
    CH: { integration: 1, waterTemp: 2, flow: 1 },
    B: { integration: 1, waterTemp: 2 }, HWB: { integration: 1, waterTemp: 2 },
    CT: { waterTemp: 2 },
    P: fan, WP: fan, HWP: fan,
    UH: { zoneTemp: 1, startStop: 1 }, EUH: { zoneTemp: 1, startStop: 1 },
    GUH: { zoneTemp: 1, startStop: 1 }, CUH: { zoneTemp: 1, startStop: 1 },
    CU: { startStop: 1 }, ACU: { startStop: 1 }, HP: { startStop: 1 },
    CRAC: { integration: 1, humidity: 1 }, CRAH: { integration: 1, humidity: 1 },
    VFD: { integration: 1 },
    FSD: { damperAct: 1 },
    WRH: { valveAct: 1 }, FTR: { valveAct: 1 }, CV: { valveAct: 1 }, CD: { damperAct: 1 }
  };

  const headers = ['Type', 'Item', 'Units', 'Qty each', 'Total', 'Basis', 'Shown on', 'Tags'];
  const tagPattern = () => new RegExp(root.HvacControlsTakeoff.EQUIPMENT_TAG_RE.source, 'gi');

  function lineDevices(line) {
    const found = Object.keys(devices).filter((id) => devices[id][1].test(line));
    const skip = new Set(found.flatMap((id) => implied[id] || []));
    return found.filter((id) => !skip.has(id));
  }

  // pages: Map of PDF page number to { text, label }. Only lines that name the unit count as
  // evidence: a device on the same diagram but beside another unit stays "Typical, verify".
  function evidenceFor(unit, pages) {
    const found = new Map();
    const pageNumbers = new Set(unit.sources.filter((source) => source.kind !== 'schedule').map((source) => source.pageNumber));
    for (const pageNumber of pageNumbers) {
      const page = pages.get(pageNumber);
      if (!page) continue;
      for (const line of page.text.split(/[\r\n]+/)) {
        const tags = [...line.matchAll(tagPattern())].map((match) => root.HvacControlsTakeoff.normalizeTag(match[0]));
        // "VAV-101 & VAV-102 CONTROLLERS" covers both; in "EF-2 INTERLOCKED WITH AHU-1" the
        // devices belong to EF-2, so only tags of the line's first equipment type count.
        const lead = tags[0]?.split('-')[0];
        if (!tags.includes(unit.tag) || unit.tag.split('-')[0] !== lead) continue;
        for (const id of lineDevices(line)) {
          if (!found.has(id)) found.set(id, new Set());
          found.get(id).add(page.label);
        }
      }
    }
    return found;
  }

  // A control valve or damper schedule row ("CV-03 HOT WATER VVRH-03") already counts the
  // valve or actuator for the unit it serves, so that unit's typical one is not added again.
  const tagged = { CV: 'valveAct', CD: 'damperAct' };
  function servedDevices(pages) {
    const served = new Map();
    for (const page of pages.values()) {
      for (const line of page.text.split(/[\r\n]+/)) {
        const tags = [...line.matchAll(tagPattern())].map((match) => root.HvacControlsTakeoff.normalizeTag(match[0]));
        const device = tagged[tags[0]?.split('-')[0]];
        if (!device) continue;
        for (const tag of tags.slice(1)) {
          if (tag.split('-')[0] in tagged) continue;
          if (!served.has(tag)) served.set(tag, new Map());
          if (!served.get(tag).has(device)) served.get(tag).set(device, tags[0]);
        }
      }
    }
    return served;
  }

  function buildBom(units, pages) {
    const rows = [];
    const served = servedDevices(pages);
    const byFamily = new Map();
    for (const unit of units) {
      if (!byFamily.has(unit.family)) byFamily.set(unit.family, []);
      byFamily.get(unit.family).push(unit);
    }
    for (const [family, members] of [...byFamily].sort(([a], [b]) => a.localeCompare(b))) {
      const tags = members.map((unit) => unit.tag);
      const scheduled = [...new Set(members.map((unit) => unit.anchor.page.replace(/ \(PDF p\. \d+\)$/, '')))];
      // Control valves and dampers are devices already: their schedule row is the BOM line.
      if (family in tagged) {
        rows.push([family, devices[tagged[family]][0], members.length, 1, members.length, 'Drawings', scheduled.join('; '), tags.join(', ')]);
        continue;
      }
      rows.push([family, 'Equipment', members.length, 1, members.length, 'Drawings', scheduled.join('; '), tags.join(', ')]);
      const evidence = new Map(members.map((unit) => [unit.tag, evidenceFor(unit, pages)]));
      const base = typical[family] || {};
      const extra = [...new Set([...evidence.values()].flatMap((found) => [...found.keys()]))].filter((id) => !(id in base));
      for (const id of [...Object.keys(base), ...extra]) {
        const covered = members.filter((unit) => served.get(unit.tag)?.has(id));
        const open = members.filter((unit) => !covered.includes(unit));
        if (id in base && !open.length) continue;
        const shownBy = open.filter((unit) => evidence.get(unit.tag).has(id));
        const units = id in base ? open : shownBy;
        const each = base[id] || 1;
        const sheets = [...new Set(shownBy.flatMap((unit) => [...evidence.get(unit.tag).get(id)]))];
        const basis = (!(id in base) || shownBy.length === units.length ? 'Drawings'
          : shownBy.length ? `Drawings for ${shownBy.length} of ${units.length}, rest typical, verify` : 'Typical, verify') +
          (covered.length ? `. ${covered.length} more counted under ${tagged.CV === id ? 'CV' : 'CD'} tags` : '');
        // The type's Equipment line lists its tags; a device line lists them only when it covers fewer.
        rows.push([family, devices[id][0], units.length, each, units.length * each, basis, sheets.join('; '),
          units.length === members.length ? '' : units.map((unit) => unit.tag).join(', ')]);
      }
    }
    return { headers, rows };
  }

  root.HvacBom = { devices, typical, lineDevices, buildBom, headers };
})(globalThis);
