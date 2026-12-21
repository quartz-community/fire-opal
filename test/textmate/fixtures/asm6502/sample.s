; clear the screen
        .org $0801
start:  lda #$00        ; black
        sta $d020
        ldx #0
loop:   sta $0400,x
        inx
        bne loop
        rts
