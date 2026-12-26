# Standalone typewriter, with an initially blank screen.
entry:
    lui s1, 0x20
    jal ra, clear_screen
    addi s9, zero, 0
    addi s10, zero, 0
    j typewriter_entry
