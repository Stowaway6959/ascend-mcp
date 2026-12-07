/*!
 * ASCEND Dose Calculation Engine
 *
 * Pure functions for peptide / drug reconstitution and dose math. Shared
 * between the live calculator (index.html) and the static page generators
 * (build-seo.js, build-longtail.js, build-syringe-draw.js, build-glp1.js,
 * build-trt.js, build-stack.js, build-best.js, build-glp1-vs.js,
 * build-trt-vs.js).
 *
 * Browser global: window.AscendDose
 * Node CommonJS: require('./assets/calc-engine.js')
 */
(function () {
  // ── Concentration ─────────────────────────────────────────────────
  // vialMg + bacMl + unit -> concentration in unit/mL
  function concentration(vialMg, bacMl, unit) {
    if (!vialMg || !bacMl) return null;
    if (unit === 'µg') return (vialMg * 1000) / bacMl;
    if (unit === 'IU')  return vialMg / bacMl;
    return vialMg / bacMl; // mg/mL default
  }

  function concentrationLabel(vialMg, bacMl, unit) {
    var c = concentration(vialMg, bacMl, unit);
    if (c == null) return null;
    var u = unit === 'µg' ? 'µg/mL' : unit === 'IU' ? 'IU/mL' : 'mg/mL';
    return fmt(c) + ' ' + u;
  }

  // ── Dose volume in mL ─────────────────────────────────────────────
  function doseVolumeMl(dose, vialMg, bacMl, unit) {
    if (!vialMg || !bacMl) return null;
    var c = unit === 'µg' ? (vialMg * 1000) / bacMl : vialMg / bacMl;
    return dose / c;
  }

  // ── IU draw on a U-100 insulin syringe ────────────────────────────
  // (100 IU per mL)
  function drawIU(volMl) {
    if (volMl == null) return null;
    return Math.round(volMl * 1000) / 10;
  }

  // ── Doses per vial ────────────────────────────────────────────────
  function dosesPerVial(vialMg, dose, unit) {
    if (!vialMg || !dose) return null;
    if (unit === 'µg') return (vialMg * 1000) / dose;
    return vialMg / dose;
  }

  // ── Vial duration in days, given doses-per-vial and freq-per-week ─
  function vialDurationDays(doses, freqPerWeek) {
    if (!doses || !freqPerWeek) return null;
    return (doses / freqPerWeek) * 7;
  }

  // ── Titration plan ────────────────────────────────────────────────
  // start, target in same unit; steps + weeksPerStep produce an array
  // of { week, dose } entries linearly interpolated. Used by GLP-1
  // titration tables and TRT dose ladders.
  function titrationPlan(start, target, steps, weeksPerStep) {
    if (!start || !target || !steps || steps < 1) return [];
    var out = [];
    for (var i = 0; i < steps; i++) {
      var dose = start + ((target - start) * i) / Math.max(1, steps - 1);
      out.push({
        week: i === 0 ? '1-' + weeksPerStep : (i * weeksPerStep + 1) + '-' + ((i + 1) * weeksPerStep),
        dose: Math.round(dose * 100) / 100,
      });
    }
    return out;
  }

  // ── Steady-state estimate (half-life based) ───────────────────────
  // Returns approximate days to 95% steady state (~4.32 half-lives).
  function steadyStateDays(halfLifeDays) {
    if (!halfLifeDays) return null;
    return Math.round(halfLifeDays * 4.32 * 10) / 10;
  }

  // ── Number formatting ─────────────────────────────────────────────
  // Returns a string with at most two decimals, no trailing zeros.
  function fmt(n) {
    if (n == null || !isFinite(n)) return '-';
    if (n % 1 === 0) return String(n);
    return (Math.round(n * 100) / 100).toString();
  }

  // Returns mL string rounded to 3 decimals, no trailing zeros.
  function fmtMl(v) {
    if (v == null || !isFinite(v)) return '-';
    return (Math.round(v * 1000) / 1000).toString().replace(/0+$/, '').replace(/\.$/, '');
  }

  // Returns IU string with at most one decimal.
  function fmtIU(iu) {
    if (iu == null || !isFinite(iu)) return '-';
    return (Math.round(iu * 10) / 10).toString().replace(/\.0$/, '');
  }

  // ── Slug helper (matches build-*.js convention) ───────────────────
  function slug(name) {
    return String(name)
      .toLowerCase()
      .replace(/\+/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  // ── Overflow check ────────────────────────────────────────────────
  // Returns true if the IU draw exceeds the syringe size.
  function isOverflow(iu, syringeSize) {
    if (iu == null || !syringeSize) return false;
    return iu > syringeSize;
  }

  // ── Recommended syringe size for a given IU draw ──────────────────
  // Picks the smallest standard insulin syringe that fits.
  function recommendedSyringe(iu) {
    if (iu == null) return 100;
    if (iu <= 30) return 30;
    if (iu <= 50) return 50;
    return 100;
  }

  var api = {
    concentration: concentration,
    concentrationLabel: concentrationLabel,
    doseVolumeMl: doseVolumeMl,
    drawIU: drawIU,
    dosesPerVial: dosesPerVial,
    vialDurationDays: vialDurationDays,
    titrationPlan: titrationPlan,
    steadyStateDays: steadyStateDays,
    fmt: fmt,
    fmtMl: fmtMl,
    fmtIU: fmtIU,
    slug: slug,
    isOverflow: isOverflow,
    recommendedSyringe: recommendedSyringe,
  };

  if (typeof window !== 'undefined') window.AscendDose = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.AscendDose = api; // ascend-mcp copy: Worker has no window/module
})();
