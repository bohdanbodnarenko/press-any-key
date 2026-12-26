# s0 keyboard, s1 VRAM, s3 next cell, s4 last key.
# s9 prompt pending, s10 game address (zero in the standalone monitor).
typewriter_entry:
    lui s0, 0x30
    addi s3, zero, 0
    addi s4, s11, 0       # Ignore the held Escape when returning from the game.
    addi s11, zero, 0

key_wait:
tour_read:
tour_key_load:
    lbu a0, 0(s0)
    beq a0, s4, key_wait
    addi s4, a0, 0
    beq a0, zero, key_wait

    addi t1, zero, 9      # Placed before the index so the adder is at rest (0 + 9) when it begins.
tour_index:
tour_ascii_index:
    addi t0, a0, -32
    bne a0, t1, key_not_tab
    beq s10, zero, key_wait
    jalr zero, 0(s10)

key_not_tab:
    beq s9, zero, type_controls
    bne t0, zero, type_printable
    addi t0, t0, 95       # Remap the first space to the final font entry.
    j type_room

type_controls:
    addi t1, zero, 8
    beq a0, t1, type_backspace
    addi t1, zero, 13
    beq a0, t1, type_newline
    addi t1, zero, 10
    beq a0, t1, type_newline

type_printable:
    sltiu t1, t0, 95
    bne t1, zero, type_room
    addi t0, zero, 31     # Question mark for other nonprinting codes.

type_room:
    addi t1, zero, 128
    bltu s3, t1, type_at_cursor
    jal ra, clear_screen
    addi s3, zero, 0

type_at_cursor:
    andi a1, s3, -16
    slli a1, a1, 3
    andi t1, s3, 15
    add a1, a1, t1
    add a1, a1, s1
    jal t6, draw_glyph
    addi s3, s3, 1
    beq s9, zero, key_wait
    addi s9, zero, 0
    addi a1, s1, 448       # Clear the eight rows occupied by the boot prompt.
    addi a2, s1, 576
    jal ra, clear_range
    j key_wait

type_newline:
    andi s3, s3, -16
    addi s3, s3, 16
    sltiu t1, s3, 128
    bne t1, zero, key_wait
    addi s3, zero, 128   # Clear only when the next glyph would use page two.
    j key_wait

type_backspace:
    beq s3, zero, key_wait
    addi s3, s3, -1
    andi a1, s3, -16
    slli a1, a1, 3
    andi t1, s3, 15
    add a1, a1, t1
    add a1, a1, s1
    addi t0, zero, 0      # Replace the previous cell with a space.
    jal t6, draw_glyph
    j key_wait
