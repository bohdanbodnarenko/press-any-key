# Zero-terminated printable ASCII. a1 destination, a2 string. Return via ra.
draw_text:
    addi a3, a1, 0
draw_text_next:
    lbu t0, 0(a2)
    beq t0, zero, draw_text_done
    addi t0, t0, -32
    addi a1, a3, 0
    jal t6, draw_glyph
    addi a2, a2, 1
    addi a3, a3, 1
    j draw_text_next
draw_text_done:
    ret

# t0 glyph index, a1 first VRAM byte. Return via t6 so draw_text keeps ra.
# Font bytes use the same bit order as VRAM. Only the left six bits are ink.
draw_glyph:
    la t2, font
    slli t1, t0, 3
    add t2, t2, t1
    addi t4, t2, 8
tour_glyph_load:
    lbu t3, 0(t2)
tour_store:
tour_vram_store:
    sb t3, 0(a1)
tour_pixel_written:
    addi a1, a1, 16
    addi t2, t2, 1
    bne t2, t4, tour_glyph_load
    jalr zero, 0(t6)
