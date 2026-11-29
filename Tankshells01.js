import { ExponentialCost, FirstFreeCost, LinearCost } from "./api/Costs";
import { BigNumber } from "./api/BigNumber";
import { theory } from "./api/Theory";
import { Utils } from "./api/Utils";

var id = "Tankshells";
var name = "Tankshells";
var description = "Tankshells";
var authors = "Door";
var version = "0.1";

// ---- Constants -------------------------------------------------------------
var RHO_SCALE = 1000;
var DIAMETER_STEP = 15;                       // cm per diameter level
var FUNCTION_UNLOCK_TAU = 31.622776601683793; // 10^1.5
var FN = { IMPACT: 1, DRAG: 2, SLOPE: 3, FLIGHT: 4 }; // function milestone levels

var MASS_DIV = 4;          // mass bonus mu = 1 + log10(1 + m) / MASS_DIV (mild, never decreases)
var DRAG_COEFF = 0.01;     // delta = m / (m + DRAG_COEFF * d^2)
var SLOPE_STEP = 5;        // theta degrees per level
var SLOPE_MAX_LEVEL = 16;  // 80 deg (1 / cos blows up at 90)
var GRAVITY = 9.81;        // m/s^2
var ANGLE_BASE = 5, ANGLE_STEP = 10, ANGLE_MAX_LEVEL = 4; // 5..45 deg

// tau = rho^0.1, rho^0.11 from drag, and from flight on A * (log10 rho)^p
// (A makes tau TAU_LOG_BOOST times the drag-level tau at log10 rho = TAU_LOG_ANCHOR)
var TAU_EXP = 0.1, TAU_EXP_DRAG = 0.11;
var TAU_LOG_POWER = 12, TAU_LOG_ANCHOR = 27, TAU_LOG_BOOST = 3;
var TAU_LOG_COEFF = TAU_LOG_BOOST * Math.pow(10, TAU_EXP_DRAG * TAU_LOG_ANCHOR)
                    / Math.pow(TAU_LOG_ANCHOR, TAU_LOG_POWER);

// 13 milestones in total; step scaled with the drag tau boost
var MILESTONE_STEP = 0.9 * (TAU_EXP_DRAG / TAU_EXP);

// ---- State -----------------------------------------------------------------
var currency;
var m, P, L, theta;         // mass, pressure, barrel length, armour slope
var d, FunctionLVL, alpha;  // diameter, function level, firing angle (milestones)

// ---- Formulas --------------------------------------------------------------
var has = (fnLevel) => FunctionLVL.level >= fnLevel;
var getm = (level) => Utils.getStepwisePowerSum(level, 2, 10, 0);
var getP = (level) => Utils.getStepwisePowerSum(level, 2, 10, 0);
var getL = (level) => Utils.getStepwisePowerSum(level, 2, 10, 1);
var getDiameter = (level) => (level + 1) * DIAMETER_STEP;
var getTheta = (level) => BigNumber.from(level * SLOPE_STEP);
var getAngle = (level) => ANGLE_BASE + level * ANGLE_STEP;
var getTauExponent = () => has(FN.DRAG) ? TAU_EXP_DRAG : TAU_EXP;

var getMassBonus = () => BigNumber.ONE + (BigNumber.ONE + getm(m.level)).log10() / MASS_DIV;

var getDragFactor = (diameter) => {
    if (!has(FN.DRAG)) return BigNumber.ONE;
    let mass = getm(m.level);
    return mass / (mass + DRAG_COEFF * diameter * diameter);
};

var getSlopeFactor = () => {
    if (!has(FN.SLOPE)) return BigNumber.ONE;
    return BigNumber.from(1 / Math.cos(theta.level * SLOPE_STEP * Math.PI / 180));
};

var getRange = (vSquared) => {
    return vSquared * Math.sin(2 * getAngle(alpha.level) * Math.PI / 180) / GRAVITY;
};

// ---- Helpers ---------------------------------------------------------------
var createStatUpgrade = (upgradeId, cost, symbol, getValue, decimals, unit) => {
    let getDesc = (level) => symbol + "=" + getValue(level).toString(decimals) + unit;
    let upgrade = theory.createUpgrade(upgradeId, currency, cost);
    upgrade.getDescription = (_) => Utils.getMath(getDesc(upgrade.level));
    upgrade.getInfo = (amount) => Utils.getMathTo(getDesc(upgrade.level), getDesc(upgrade.level + amount));
    return upgrade;
};

var createRangeMilestone = (index, maxLevel, text, getValue, unit) => {
    let upgrade = theory.createMilestoneUpgrade(index, maxLevel);
    let refresh = () => {
        upgrade.info = getValue(upgrade.level) + unit + " to " + getValue(upgrade.level + 1) + unit;
    };
    upgrade.description = text;
    upgrade.boughtOrRefunded = (_) => {
        refresh();
        theory.invalidatePrimaryEquation();
        theory.invalidateSecondaryEquation();
    };
    refresh();
    return upgrade;
};

var FUNCTION_TEXTS = [
    "Calculate the impact force of the shell",
    "Calculate the drag force and change tau conversion",
    "Slope the armour: the steeper it gets, the more rho you gain",
    "Calculate the flight distance and change tau conversion"
];

var refreshFunctionInfo = () => {
    FunctionLVL.info = "Function Level: " + FunctionLVL.level;
    FunctionLVL.description = FUNCTION_TEXTS[Math.min(FunctionLVL.level, FUNCTION_TEXTS.length - 1)];
};

var updateAvailability = () => {
    FunctionLVL.isAvailable = theory.tau > FUNCTION_UNLOCK_TAU;
    theta.isAvailable = has(FN.SLOPE);
    alpha.isAvailable = has(FN.FLIGHT);
};

var getTauCoeffLatex = () => {
    let exponent = Math.floor(Math.log10(TAU_LOG_COEFF));
    return (TAU_LOG_COEFF / Math.pow(10, exponent)).toFixed(1) + "\\cdot 10^{" + exponent + "}";
};

// ---- Init ------------------------------------------------------------------
var init = () => {
    currency = theory.createCurrency();
    theory.secondaryEquationScale = 1.2;

    m = createStatUpgrade(0, new FirstFreeCost(new ExponentialCost(2, Math.log2(1.3))), "m", getm, 0, "mg");
    P = createStatUpgrade(1, new FirstFreeCost(new ExponentialCost(1, Math.log2(2))), "P", getP, 1, "mpa");
    L = createStatUpgrade(2, new ExponentialCost(10, Math.log2(1.3)), "L", getL, 2, "mm");
    theta = createStatUpgrade(3, new ExponentialCost(1e12, Math.log2(2)), "{\\theta}", getTheta, 0, "^{\\circ}");
    theta.maxLevel = SLOPE_MAX_LEVEL;

    theory.createPublicationUpgrade(0, currency, 1e4);
    theory.createBuyAllUpgrade(1, currency, 1e6);
    theory.createAutoBuyerUpgrade(2, currency, 1e8);

    theory.setMilestoneCost(new LinearCost(0, MILESTONE_STEP));

    d = createRangeMilestone(0, 5, "Increase the Diameter of the barrel by " + DIAMETER_STEP + "cm",
                             getDiameter, "cm");

    FunctionLVL = theory.createMilestoneUpgrade(1, FN.FLIGHT);
    FunctionLVL.boughtOrRefunded = (_) => {
        refreshFunctionInfo();
        updateAvailability();
        theory.invalidatePrimaryEquation();
        theory.invalidateSecondaryEquation();
        theory.invalidateTertiaryEquation();
    };

    alpha = createRangeMilestone(2, ANGLE_MAX_LEVEL,
                                 "Increase the firing angle by " + ANGLE_STEP + "° (max " + getAngle(ANGLE_MAX_LEVEL) + "°)",
                                 getAngle, "°");

    theory.createStoryChapter(0, "The diameter...",
        "So you decided to increase something\n\nThe diameter of course\nbigger round equals bigger result, no?\n\nThis HOPEFULLY will speed up the progress...\nor?",
        () => d.level > 0);
    theory.createStoryChapter(1, "You cant continue like this...",
        "Your calculations are slowing down...\nTo a point where you can't continue...\n\nA function change is needed.\nNow\n\nBut what will you do?\n\n\n\nImpact...\nImpact force of the shell...\nYes.\nYES!\nThis is it.\nThis will be the breaktrough.",
        () => theory.tau > FUNCTION_UNLOCK_TAU);

    refreshFunctionInfo();
    updateAvailability();
};

// ---- Game loop -------------------------------------------------------------
var tick = (elapsedTime, multiplier) => {
    let dt = BigNumber.from(elapsedTime * multiplier);
    let diameter = getDiameter(d.level);
    let vSquared = getP(P.level) * getL(L.level + 1) * (Math.PI * diameter * diameter) / 2;
    let gain = getMassBonus();

    if (!has(FN.IMPACT)) {
        gain = gain * vSquared.sqrt();                       // rho' = mu * v
    } else {
        let vAfterDrag = vSquared * getDragFactor(diameter);
        gain = gain * vAfterDrag / 2 * getSlopeFactor();     // rho' = mu * E / cos(theta)
        if (has(FN.FLIGHT)) gain = gain * getRange(vAfterDrag);
    }

    currency.value += RHO_SCALE * dt * theory.publicationMultiplier * gain;
};

var postPublish = () => updateAvailability();

// ---- Equations -------------------------------------------------------------
var getPrimaryEquation = () => {
    let term = "\\mu " + (has(FN.IMPACT) ? "E" : "v") + (has(FN.FLIGHT) ? " R" : "");
    return "\\dot\\rho = " + (has(FN.SLOPE) ? "\\frac{" + term + "}{\\cos\\theta}" : term);
};

var getSecondaryEquation = () => {
    let lines = [
        "v = \\sqrt{\\frac{P \\pi d^2 L}{2}}",
        "\\mu = 1 + \\frac{\\log_{10}(1+m)}{" + MASS_DIV + "}"
    ];
    if (has(FN.DRAG)) lines[1] += ",\\; \\delta = \\frac{m}{m + " + DRAG_COEFF + "d^2}";
    if (has(FN.IMPACT)) lines.push("E = \\frac{1}{2} " + (has(FN.DRAG) ? "\\delta " : "") + "v^2");
    if (has(FN.FLIGHT)) lines.push("R = \\frac{\\delta v^2 \\sin(2\\alpha)}{" + GRAVITY + "}");

    theory.secondaryEquationHeight = 40 * lines.length + 40;
    return "\\begin{matrix}" + lines.join("\\\\") + "\\end{matrix}";
};

var getTertiaryEquation = () => {
    if (has(FN.FLIGHT)) {
        return theory.latexSymbol + "=" + getTauCoeffLatex() + "(\\log_{10}\\max\\rho)^{" + TAU_LOG_POWER + "}";
    }
    return theory.latexSymbol + "=\\max\\rho^{" + getTauExponent() + "}";
};

// ---- Prestige / tau --------------------------------------------------------
var getPublicationMultiplier = (tau) => tau.pow(3) / 3;
var getPublicationMultiplierFormula = (tau) => "\\frac{{" + tau + "}^{3}}{3}";

var getTau = () => {
    if (!has(FN.FLIGHT)) return currency.value.pow(getTauExponent());
    let x = currency.value.max(BigNumber.ONE).log10();
    return BigNumber.from(TAU_LOG_COEFF) * x.pow(TAU_LOG_POWER);
};

var getCurrencyFromTau = (tau) => {
    let safeTau = tau.max(BigNumber.ONE);
    if (!has(FN.FLIGHT)) return [safeTau.pow(1 / getTauExponent()), currency.symbol];
    let x = (safeTau / BigNumber.from(TAU_LOG_COEFF)).pow(1 / TAU_LOG_POWER);   // inverse of A * x^p
    return [BigNumber.from(10).pow(x), currency.symbol];
};

var get2DGraphValue = () => currency.value.sign * (BigNumber.ONE + currency.value.abs()).log10().toNumber();

init();
