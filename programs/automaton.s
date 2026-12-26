# A one-dimensional cellular automaton on a ring of 128 cells.
# Space pauses/resumes, N advances once, R switches rules, S reseeds.
# s1 VRAM, s2 IO, s3 output row byte offset, s4 last key, s5 paused,
# s6 rule mask (0 for Rule 90, -1 for Rule 30), s7 cycle deadline, s8 RAM row.
entry:
    lui s1, 0x20
    lui s2, 0x30
    lui s8, 0x10
    addi s4, zero, 0
    addi s5, zero, 0
    addi s6, zero, 0

ca_seed:
    jal ra, clear_screen
    sw zero, 0(s8)
    sw zero, 4(s8)
    sw zero, 8(s8)
    sw zero, 12(s8)
    addi s3, zero, 0
    addi t0, zero, 128
    sb t0, 8(s8)
    sb t0, 8(s1)          # One live cell at x=64.

ca_row_ready:
    lw s7, 4(s2)
    addi s7, s7, 1250
    addi s7, s7, 1250

ca_wait:
    lbu a0, 0(s2)
    beq a0, s4, ca_check_timer
    addi s4, a0, 0
    addi t0, zero, 32
    beq a0, t0, ca_pause
    ori a0, a0, 32
    addi t0, zero, 110
    beq a0, t0, ca_advance
    addi t0, zero, 114
    beq a0, t0, ca_rule
    addi t0, zero, 115
    beq a0, t0, ca_seed

ca_check_timer:
    bne s5, zero, ca_wait
    lw t0, 4(s2)
    sub t0, t0, s7
    blt t0, zero, ca_wait
    j ca_advance

ca_pause:
    xori s5, s5, 1
    j ca_row_ready

ca_rule:
    xori s6, s6, -1
    j ca_seed

ca_advance:
    addi s3, s3, 16
    andi s3, s3, 1023
    add a1, s1, s3
    addi a2, s8, 0
    addi a3, s8, 16
    lbu t0, 15(s8)
    lbu t1, 0(s8)
    sb t1, 16(s8)         # Save the old first byte for the ring seam.

ca_next_byte:
    lbu t2, 1(a2)
    slli t3, t1, 1
    srli t4, t2, 7
    or t3, t3, t4         # Right neighbor in each bit.
    and t5, t1, s6
    or t3, t3, t5         # Rule 30 includes the center on this side.
    srli t4, t1, 1
    slli t5, t0, 7
    or t4, t4, t5         # Left neighbor in each bit.
    xor t3, t3, t4
    sb t3, 0(a2)
    sb t3, 0(a1)
    addi t0, t1, 0
    addi t1, t2, 0
    addi a1, a1, 1
    addi a2, a2, 1
    bne a2, a3, ca_next_byte
    j ca_row_ready
