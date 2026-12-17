// Arduino as Obsidian has it: prism-arduino.js (`Prism.languages.extend('cpp', …)`: `keyword` and
// `constant` replaced in place, `builtin` added at the end). The copy of C++ is made right after
// prism-cpp.js, before prism-cilkcpp.js and prism-opencl.js inserted their types into C++, so it
// has none of them. The effective grammar is `scripts/dump-grammar.ts arduino 3`. Token types in
// Obsidian's order.
//
// `extend` clones C++ deeply, and every reference to C++ inside it becomes the clone: a macro's
// expression and a generic function's arguments are Arduino (with its keywords, constants and
// builtins). `base-clause`'s inside is C++'s own copy, cloned as is: the same grammar as C++'s
// (`cpp["base-clause"]`, reused). C's and C++'s matchers are reused (`cMatchers`, `cppMatchers`);
// the three word lists are Arduino's own, each `\b(?:…)\b` without flags (`words`).
import type { Grammar, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { cMatchers as c } from "./c";
import { cpp, cppMatchers as m } from "./cpp";
import type { LanguageDefinition } from "./definition";

/** `keyword` (prism-arduino.js), in the regex's order. */
const KEYWORDS = (
  "String array bool boolean break byte case catch continue default do double else finally " +
  "for function goto if in instanceof int integer long loop new null return setup string " +
  "switch throw try void while word "
)
  .trim()
  .split(" ");

/** `constant` (prism-arduino.js), in the regex's order. */
const CONSTANTS = (
  "ANALOG_MESSAGE DEFAULT DIGITAL_MESSAGE EXTERNAL FIRMATA_STRING HIGH INPUT INPUT_PULLUP " +
  "INTERNAL INTERNAL1V1 INTERNAL2V56 LED_BUILTIN LOW OUTPUT REPORT_ANALOG REPORT_DIGITAL " +
  "SET_PIN_MODE SYSEX_START SYSTEM_RESET "
)
  .trim()
  .split(" ");

/** `builtin` (prism-arduino.js), in the regex's order. */
const BUILTINS = (
  "Audio BSSID Bridge Client Console EEPROM Esplora EsploraTFT Ethernet EthernetClient " +
  "EthernetServer EthernetUDP File FileIO FileSystem Firmata GPRS GSM GSMBand GSMClient " +
  "GSMModem GSMPIN GSMScanner GSMServer GSMVoiceCall GSM_SMS HttpClient IPAddress IRread " +
  "Keyboard KeyboardController LiquidCrystal LiquidCrystal_I2C Mailbox Mouse MouseController " +
  "PImage Process RSSI RobotControl RobotMotor SD SPI SSID Scheduler Serial Server Servo " +
  "SoftwareSerial Stepper Stream TFT Task USBHost WiFi WiFiClient WiFiServer WiFiUDP Wire " +
  "YunClient YunServer abs addParameter analogRead analogReadResolution analogReference " +
  "analogWrite analogWriteResolution answerCall attach attachGPRS attachInterrupt attached " +
  "autoscroll available background beep begin beginPacket beginSD beginSMS beginSpeaker " +
  "beginTFT beginTransmission beginWrite bit bitClear bitRead bitSet bitWrite blink " +
  "blinkVersion buffer changePIN checkPIN checkPUK checkReg circle cityNameRead cityNameWrite " +
  "clear clearScreen click close compassRead config connect connected constrain cos " +
  "countryNameRead countryNameWrite createChar cursor debugPrint delay delayMicroseconds " +
  "detach detachInterrupt digitalRead digitalWrite disconnect display displayLogos drawBMP " +
  "drawCompass encryptionType end endPacket endSMS endTransmission endWrite exists exitValue " +
  "fill find findUntil flush gatewayIP get getAsynchronously getBand getButton " +
  "getCurrentCarrier getIMEI getKey getModifiers getOemKey getPINUsed getResult " +
  "getSignalStrength getSocket getVoiceCallStatus getXChange getYChange hangCall height " +
  "highByte home image interrupts isActionDone isDirectory isListening isPIN isPressed " +
  "isValid keyPressed keyReleased keyboardRead knobRead leftToRight line lineFollowConfig " +
  "listen listenOnLocalhost loadImage localIP lowByte macAddress maintain map max " +
  "messageAvailable micros millis min mkdir motorsStop motorsWrite mouseDragged mouseMoved " +
  "mousePressed mouseReleased move noAutoscroll noBlink noBuffer noCursor noDisplay noFill " +
  "noInterrupts noListenOnLocalhost noStroke noTone onReceive onRequest open openNextFile " +
  "overflow parseCommand parseFloat parseInt parsePacket pauseMode peek pinMode playFile " +
  "playMelody point pointTo position pow prepare press print printFirmwareVersion " +
  "printVersion println process processInput pulseIn put random randomSeed read " +
  "readAccelerometer readBlue readButton readBytes readBytesUntil readGreen " +
  "readJoystickButton readJoystickSwitch readJoystickX readJoystickY readLightSensor " +
  "readMessage readMicrophone readNetworks readRed readSlider readString readStringUntil " +
  "readTemperature ready rect release releaseAll remoteIP remoteNumber remotePort remove " +
  "requestFrom retrieveCallingNumber rewindDirectory rightToLeft rmdir robotNameRead " +
  "robotNameWrite run runAsynchronously runShellCommand runShellCommandAsynchronously running " +
  "scanNetworks scrollDisplayLeft scrollDisplayRight seek sendAnalog sendDigitalPortPair " +
  "sendDigitalPorts sendString sendSysex serialEvent setBand setBitOrder setClockDivider " +
  "setCursor setDNS setDataMode setFirmwareVersion setMode setPINUsed setSpeed setTextSize " +
  "setTimeout shiftIn shiftOut shutdown sin size sqrt startLoop step stop stroke subnetMask " +
  "switchPIN tan tempoWrite text tone transfer tuneWrite turn updateIR userNameRead " +
  "userNameWrite voiceCall waitContinue width write writeBlue writeGreen writeJSON " +
  "writeMessage writeMicroseconds writeRGB writeRed yield "
)
  .trim()
  .split(" ");

/** Arduino's own matchers. */
export const arduinoMatchers = {
  keyword: words(KEYWORDS),
  constant: words(CONSTANTS),
  builtin: words(BUILTINS),
};

const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };

export const arduino: Grammar = {
  comment: commentPattern,
  char: charPattern,
  // macro and generic-function below: they refer to this grammar
  macro: undefined,
  module: cpp.module,
  "raw-string": cpp["raw-string"],
  string: stringPattern,
  "base-clause": cpp["base-clause"],
  "class-name": cpp["class-name"],
  "generic-function": undefined,
  keyword: { match: arduinoMatchers.keyword },
  constant: { match: arduinoMatchers.constant },
  function: { match: c.function },
  number: { match: m.number, greedy: true },
  "double-colon": { match: m.doubleColon, alias: "punctuation" },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: m.boolean },
  builtin: { match: arduinoMatchers.builtin },
};
// a macro's expression and a generic function's arguments are Arduino again
arduino.macro = {
  match: c.macro,
  greedy: true,
  alias: "property",
  inside: {
    string: [{ match: c.includePath }, stringPattern],
    char: charPattern,
    comment: commentPattern,
    "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
    directive: { match: c.directive, alias: "keyword" },
    "directive-hash": { match: c.directiveHash },
    punctuation: { match: c.macroPunctuation },
    expression: { match: c.expression, inside: arduino },
  },
};
arduino["generic-function"] = {
  match: m.genericFunction,
  inside: {
    function: { match: m.genericName },
    generic: { match: m.genericArguments, alias: "class-name", inside: arduino },
  },
};

export const definition: LanguageDefinition = { prism: "arduino", grammar: arduino };
