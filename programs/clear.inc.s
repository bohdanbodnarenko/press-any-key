# Clear VRAM using aligned words. clear_range takes a1 start, a2 end
# (exclusive), both 64-byte aligned. Neither routine clobbers temporaries.
clear_screen:
    addi a1, s1, 0
    addi a2, s1, 1024
clear_range:
    sw zero, 0(a1)
    sw zero, 4(a1)
    sw zero, 8(a1)
    sw zero, 12(a1)
    sw zero, 16(a1)
    sw zero, 20(a1)
    sw zero, 24(a1)
    sw zero, 28(a1)
    sw zero, 32(a1)
    sw zero, 36(a1)
    sw zero, 40(a1)
    sw zero, 44(a1)
    sw zero, 48(a1)
    sw zero, 52(a1)
    sw zero, 56(a1)
    sw zero, 60(a1)
    addi a1, a1, 64
    bne a1, a2, clear_range
    ret
