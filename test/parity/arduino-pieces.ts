// Every construct of Arduino's grammar (C++'s, copied before cilkcpp and opencl changed C++, with
// Arduino's own `keyword`, `constant` and `builtin`) and the characters around its edges. C++'s
// pieces (with C's) reach the patterns Arduino shares with C++; the ones here reach Arduino's word
// lists: every word, words that only start or end like one (`\b` on each side), words that are a
// prefix of another (`in`/`int`/`integer`, `INTERNAL`/`INTERNAL1V1`), the cases that differ
// (`String`/`string`, ASCII-only, no `i` flag), and words in a macro's expression or a generic
// function's arguments (Arduino again there) and in a base clause (C++'s copy there).
import { PIECES as CPP_PIECES } from "./cpp-pieces";

const KEYWORDS =
  "String array bool boolean break byte case catch continue default do double else finally " +
  "for function goto if in instanceof int integer long loop new null return setup string " +
  "switch throw try void while word";
const CONSTANTS =
  "ANALOG_MESSAGE DEFAULT DIGITAL_MESSAGE EXTERNAL FIRMATA_STRING HIGH INPUT INPUT_PULLUP " +
  "INTERNAL INTERNAL1V1 INTERNAL2V56 LED_BUILTIN LOW OUTPUT REPORT_ANALOG REPORT_DIGITAL " +
  "SET_PIN_MODE SYSEX_START SYSTEM_RESET";
// a selection of the builtins (all of them are in the real files): the ones that are a prefix of
// another, the ones that share a start, and the common ones
const BUILTINS =
  "Audio BSSID Client Console EEPROM Esplora EsploraTFT Ethernet EthernetClient EthernetServer " +
  "EthernetUDP File FileIO FileSystem GSM GSMBand GSM_SMS IRread Keyboard KeyboardController " +
  "LiquidCrystal LiquidCrystal_I2C Serial Server Servo SoftwareSerial SPI SD TFT WiFi " +
  "WiFiClient Wire abs analogRead analogReadResolution analogWrite attach attachGPRS attached " +
  "available begin beginPacket beginTransmission bit bitClear bitRead delay delayMicroseconds " +
  "digitalRead digitalWrite end endPacket find findUntil get getButton map millis micros " +
  "pinMode print println read readString write tone noTone random randomSeed shiftOut " +
  "pulseIn sin cos tan sqrt min max";

const words = (s: string) => s.split(" ");

const ARDUINO = [
  // every word, alone and next to the characters that make `\b` fail or hold
  ...words(KEYWORDS),
  ...words(KEYWORDS),
  ...words(CONSTANTS),
  ...words(CONSTANTS),
  ...words(BUILTINS),
  ...words(BUILTINS),
  " ",
  " ",
  " ",
  "\n",
  "(",
  ")",
  ";",
  "_",
  "x",
  "1",
  "é",
  " ",
  // prefixes and longer words
  "in",
  "int",
  "integer",
  "integers",
  "instanceof",
  "inx",
  "INTERNAL1",
  "INTERNAL1V",
  "INTERNAL1V1x",
  "INTERNAL2V56",
  "INPUT_PULL",
  "LOWER",
  "HIGH_",
  "_HIGH",
  "high",
  "High",
  "string",
  "STRING",
  "Strings",
  "xString",
  "boolean_t",
  "Serial1",
  "SerialUSB",
  "Serial.",
  "Serial.begin(9600);",
  "Serial.println(x);",
  "Serialé",
  "éSerial",
  "loop",
  "setup",
  "void setup() {",
  "void loop() {",
  "delay(1000);",
  "delayMicro",
  // keywords Arduino dropped from C++'s (plain words now, or a function before `(`)
  "class",
  "struct",
  "const",
  "unsigned",
  "static",
  "char",
  "float",
  "uint8_t",
  "nullptr",
  "true",
  "false",
  // in a macro's expression and a generic function's arguments (Arduino there)
  "#define LED LED_BUILTIN\n",
  "#define F(x) digitalWrite(x, HIGH)\n",
  "#if INPUT\n",
  "#x Serial String\n",
  "\n#define P pinMode(13, OUTPUT)",
  "f<String>(",
  "f<Serial, HIGH>(x)",
  "map<word>(",
  // in a base clause (C++'s copy there: no Arduino words)
  "class A : String {",
  "class A : public Serial, HIGH {",
  "struct B : word;",
  // whole sketches
  "void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n",
  "void loop() {\n  digitalWrite(13, HIGH);\n  delay(1000);\n  digitalWrite(13, LOW);\n}\n",
  'String s = "hi";\nSerial.println(s);\n',
  "int v = analogRead(A0);\nboolean b = v > 512;\n",
  "attachInterrupt(digitalPinToInterrupt(2), isr, RISING);\n",
  "#include <Servo.h>\nServo myservo;\n",
];

export const PIECES = [...CPP_PIECES, ...ARDUINO, ...ARDUINO];
