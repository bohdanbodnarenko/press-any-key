# Boot entry at ROM address zero.
entry:
    lui s1, 0x20
    jal ra, clear_screen
    addi a1, s1, 449       # Row 28, byte column 1.
    la a2, boot_prompt
    jal ra, draw_text
    addi s9, zero, 1       # Dismiss the prompt after painting the first key.
    la s10, game_entry     # TAB jumps to the game in this ROM.
    j typewriter_entry

boot_prompt:
    .ascii "Press any key"
    .byte 0
    .align 2
