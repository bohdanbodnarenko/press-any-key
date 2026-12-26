# Signal Loom. A appends 0, D appends 1. Match the four-lamp target
# before using all three shifts. Each of the twelve cards gives 1–3 points
# based on shifts left, or zero if missed.
# s1 VRAM, s2 keyboard, s3 tape, s4 last key, s5 goal, s6 shifts remaining,
# s7 card pointer, s8 score tens, s9 score ones, s10 card number,
# s11 carries a held Escape back to the boot prompt.
# One press is one move, however long the key is held.
# After each card WON or MISSED stands on the screen until Enter: nothing else
# ends it, however long it takes to read. Enter deals the same card again and
# keeps the points; after WON it deals the next card, and after the twelfth it
# starts a new game.
game_entry:
    lui s1, 0x20
    lui s2, 0x30
    lbu s4, 0(s2)
    addi s3, zero, 0
    addi s8, zero, 0
    addi s9, zero, 0
    addi s10, zero, 1
    la s7, loom_cards
    jal ra, clear_screen
    la a2, loom_heading
    addi a1, s1, 3         # Clear of the board's own label in the corner.
    jal ra, draw_text
    addi a2, a2, 1         # The next string begins after the zero.
    addi a1, s1, 128
    jal ra, draw_text
    addi a2, a2, 1
    addi a1, s1, 384
    jal ra, draw_text
    addi a2, a2, 1
    addi a1, s1, 640
    jal ra, draw_text
    addi a2, a2, 1
    addi a1, s1, 768
    jal ra, draw_text
    addi a2, a2, 1
    addi a1, s1, 778
    jal ra, draw_text

loom_round:
    # Twelve authored targets. Each card begins with the previous card's
    # goal, so all routes can reach the new goal within three shifts.
    lbu s5, 0(s7)
    addi s6, zero, 3
    addi a0, s5, 0
    addi a1, s1, 152       # Row 9, byte column 8.
    jal ra, loom_lamps
    sltiu a4, s10, 10
    addi t0, zero, 17      # The digit 1, or 0 on the first nine cards.
    sub t0, t0, a4
    addi a1, s1, 773
    jal t6, draw_glyph
    addi t0, s10, 16
    bne a4, zero, loom_card_ones
    addi t0, t0, -10
loom_card_ones:
    addi a1, s1, 774
    jal t6, draw_glyph
    la a2, loom_controls   # Over the word about the card before.
    jal ra, loom_line

loom_draw_turn:
    jal ra, loom_state

game_wait:
    # The same key counts again only after the keyboard has read 0.
    lbu a0, 0(s2)
    beq a0, s4, game_wait
    addi s4, a0, 0
    addi t0, zero, 27
    beq a0, t0, loom_exit
    addi t0, zero, 13
    beq a0, t0, loom_again
    beq s6, zero, game_wait # The card is over: MISSED,
    beq s3, s5, game_wait  # or WON.
    ori a0, a0, 32
    addi t1, a0, -97
    addi a0, zero, 0       # A gives 0, the new bit itself.
    beq t1, zero, loom_shift
    addi t0, zero, 3
    bne t1, t0, game_wait
    addi a0, zero, 1       # D gives 1.
loom_shift:
    slli s3, s3, 1
    or s3, s3, a0
    andi s3, s3, 15
    addi s6, s6, -1
    la a2, loom_missed
    beq s3, s5, loom_hit
    bne s6, zero, loom_draw_turn
    j loom_verdict

loom_hit:
    la a2, loom_won
    addi t0, zero, 12
    bne s10, t0, loom_points
    la a2, loom_finish
loom_points:
    addi s9, s9, 1
    add s9, s9, s6
    sltiu t0, s9, 10
    bne t0, zero, loom_verdict
    addi s9, s9, -10
    addi s8, s8, 1

loom_verdict:
    # The word, the tape as it is after the last move, and the points.
    jal ra, loom_line
    j loom_draw_turn

loom_again:
    bne s3, s5, loom_deal
    addi t0, zero, 12
    beq s10, t0, game_entry
    addi s10, s10, 1
    addi s7, s7, 1
loom_deal:
    # The word goes at once: it is longer than the keys that take its place.
    addi a1, s1, 896
    addi a2, s1, 1024
    jal ra, clear_range
    lbu s3, -1(s7)         # The goal of the card before is the starting tape.
    j loom_round

# The bottom line of text, from a2.
loom_line:
    addi a1, s1, 896
    j draw_text

# The tape, the shifts left and the points.
loom_state:
    addi t5, ra, 0
    addi a0, s3, 0
    addi a1, s1, 408       # Row 25, byte column 8.
    jal ra, loom_lamps
    addi t0, s6, 16
    addi a1, s1, 648
    jal t6, draw_glyph
    addi t0, s8, 16
    addi a1, s1, 782
    jal t6, draw_glyph
    addi t0, s9, 16
    addi a1, s1, 783
    jal t6, draw_glyph
    jalr zero, 0(t5)

loom_exit:
    addi s11, s4, 0
    jalr zero, 0(zero)

# Draw four 8x6 lamps in one aligned VRAM word per row.
# The left lamp represents bit 3. A set lamp fills its outline.
loom_lamps:
    lui t0, 0x7e7e8
    addi t0, t0, -386     # 0x7e7e7e7e, top and bottom.
    sw t0, 0(a1)
    sw t0, 80(a1)
    lui t0, 0x42424
    addi t0, t0, 578      # 0x42424242, empty outlines.
    addi t1, zero, 24
    addi t2, zero, 60     # Fill mask inside one outline.
loom_lamp_bit:
    andi t3, a0, 1
    sub t3, zero, t3
    and t3, t3, t2
    sll t3, t3, t1
    or t0, t0, t3
    srli a0, a0, 1
    addi t1, t1, -8
    bge t1, zero, loom_lamp_bit
    sw t0, 16(a1)
    sw t0, 32(a1)
    sw t0, 48(a1)
    sw t0, 64(a1)
    ret

    .byte 0                # The tape before the first card.
loom_cards:
    .byte 5, 11, 12, 3, 6, 9, 7, 13, 10, 1, 4, 2
loom_heading:
    .ascii "SIGNAL LOOM"
    .byte 0
loom_goal_label:
    .ascii "GOAL"
    .byte 0
loom_tape_label:
    .ascii "TAPE"
    .byte 0
loom_shift_label:
    .ascii "LEFT"
    .byte 0
loom_card_label:
    .ascii "CARD"
    .byte 0
loom_points_label:
    .ascii "PTS"
    .byte 0
loom_controls:
    .ascii "A 0 D 1"
    .byte 0
loom_missed:
    .ascii "MISSED: ENTER"
    .byte 0
loom_won:
    .ascii "WON: ENTER"
    .byte 0
loom_finish:
    .ascii "ALL WON: ENTER"
    .byte 0
    .align 2
    .word 0, 0, 0, 0, 0, 0, 0 # Room left over: the font stays at the address it had.
