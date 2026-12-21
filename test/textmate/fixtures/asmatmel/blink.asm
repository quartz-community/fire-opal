; Blink an LED on PB5 (written for Opal's tests)
.include "m328pdef.inc"
.def  temp = r16
.equ  DELAY = 0xFF
#define LED PB5

.cseg
.org 0x0000
        rjmp  reset            ; reset vector

reset:  ldi   temp, HIGH(RAMEND)
        out   SPH, temp
        ldi   temp, LOW(RAMEND)
        out   SPL, temp
        sbi   DDRB, LED        // output
        ldi   r17, (1<<DDB5) | 0b00000001
loop:   sbi   PINB, LED
        ldi   r24, $FF
        rcall wait
        ld    r0, X+
        st    -Y, r1
        ldd   r2, Z+4
        brne  loop
        rjmp  loop
wait:   dec   r24
        brne  wait
        ret
/* data */
msg:    .db   "Hello", 0x0A, 0
table:  .dw   1000, %1010, 'A'
.macro  SETB
        sbi   @0, @1
.endmacro
