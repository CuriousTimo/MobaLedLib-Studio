//! Which bootloader a Nano has, before uploading (#34), the way the Excel tool finds out
//! (`Get_Arduino_Baudrate`, `DetectArduino`, `GetDeviceInformation` and
//! `Check_If_Arduino_could_be_programmed_and_set_Board_type`).
//!
//! The Arduino is reset with DTR and asked for STK500 sync, at 115200 and at 57600 baud by turns.
//! The old bootloader answers at 57600, the new one (Optiboot) at 115200. With the wrong board
//! type avrdude tries ten times for about 50 seconds; this takes a few seconds and picks the
//! right one.

use std::io::{self, Read, Write};
use std::time::Duration;

const STK_OK: u8 = 0x10;
const STK_FAILED: u8 = 0x11;
const STK_INSYNC: u8 = 0x14;
const CRC_EOP: u8 = 0x20;
const GET_PARAMETER: u8 = 0x41;
const GET_SYNC: u8 = 0x30;
const READ_SIGN: u8 = 0x75;
const HW_VER: u8 = 0x80;
const SW_MAJOR: u8 = 0x81;
const SW_MINOR: u8 = 0x82;

/// The board types this chooses between (the values of the board list in the upload dialog).
pub const NANO_OLD: &str = "arduino:avr:nano:cpu=atmega328old";
pub const NANO_NEW: &str = "arduino:avr:nano";

/// What the bootloader told about itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub baud: u32,
    pub hw: u8,
    pub sw_major: u8,
    pub sw_minor: u8,
    /// Device signature, e.g. 0x1E950F for an ATmega328P
    pub signature: u32,
}

impl Found {
    /// The board type for the upload: 57600 baud is the old bootloader, 115200 the new one.
    pub fn fqbn(&self) -> &'static str {
        if self.baud == 57600 {
            NANO_OLD
        } else {
            NANO_NEW
        }
    }

    /// For the log, e.g. "ATmega328P, bootloader 8.0 at 115200 baud".
    pub fn describe(&self) -> String {
        let cpu = match self.signature {
            0x1E950F => "ATmega328P".to_string(),
            0x1E9514 => "ATmega328".to_string(),
            0x1E9516 => "ATmega328PB".to_string(),
            s => format!("signature {s:06X}"),
        };
        format!("{cpu}, bootloader {}.{} at {} baud", self.sw_major, self.sw_minor, self.baud)
    }
}

/// Whether the board type is one this can check: an AVR Nano.
pub fn applies_to(fqbn: &str) -> bool {
    fqbn == NANO_NEW || fqbn.starts_with("arduino:avr:nano:")
}

/// An open serial connection to the Arduino.
pub trait Link {
    /// Reset the Arduino: DTR on, wait, DTR off.
    fn reset(&mut self, pulse: Duration) -> io::Result<()>;
    /// Drop whatever is waiting in the buffers.
    fn clear(&mut self) -> io::Result<()>;
    fn write_all(&mut self, data: &[u8]) -> io::Result<()>;
    /// Read up to `buf.len()` bytes; returns how many arrived before the read timeout.
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize>;
}

/// Opens the port at a baud rate.
pub trait Opener {
    type L: Link;
    fn open(&self, baud: u32) -> io::Result<Self::L>;
}

/// `Transact`: send a command with CRC_EOP and read the answer. Empty if there was none or it was
/// not a complete STK500 answer.
fn transact<L: Link>(l: &mut L, cmd: &[u8], n: usize) -> Vec<u8> {
    let mut msg = cmd.to_vec();
    msg.push(CRC_EOP);
    if l.clear().is_err() || l.write_all(&msg).is_err() {
        return Vec::new();
    }
    let mut buf = vec![0u8; n];
    let mut got = 0;
    while got < n {
        match l.read(&mut buf[got..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => got += k,
        }
    }
    buf.truncate(got);
    let complete = buf.first() == Some(&STK_INSYNC) && matches!(buf.last(), Some(&STK_OK) | Some(&STK_FAILED));
    if complete {
        buf
    } else {
        Vec::new()
    }
}

fn parameter<L: Link>(l: &mut L, p: u8) -> Option<u8> {
    let d = transact(l, &[GET_PARAMETER, p], 3);
    (d.len() == 3 && d[2] == STK_OK).then(|| d[1])
}

/// `DetectArduino` at one baud rate: reset, then up to three sync attempts.
fn detect_at<O: Opener>(o: &O, baud: u32, pulse: Duration) -> io::Result<Option<Found>> {
    let mut l = o.open(baud)?;
    l.reset(pulse)?;
    for _ in 0..3 {
        if transact(&mut l, &[GET_SYNC], 2) != [STK_INSYNC, STK_OK] {
            continue;
        }
        let sig = transact(&mut l, &[READ_SIGN], 5);
        if sig.len() != 5 || sig[4] != STK_OK {
            continue;
        }
        let (Some(hw), Some(sw_major), Some(sw_minor)) =
            (parameter(&mut l, HW_VER), parameter(&mut l, SW_MAJOR), parameter(&mut l, SW_MINOR))
        else {
            continue;
        };
        let signature = (sig[1] as u32) << 16 | (sig[2] as u32) << 8 | sig[3] as u32;
        return Ok(Some(Found { baud, hw, sw_major, sw_minor, signature }));
    }
    Ok(None)
}

/// `Get_Arduino_Baudrate`: up to eight tries, switching between the two baud rates, starting with
/// the one of the chosen board type. The first four use a 20 ms reset pulse, the others 150 ms
/// (some Arduinos are only found with one of them). An error opening the port ends the search.
pub fn detect<O: Opener>(o: &O, chosen_fqbn: &str) -> io::Result<Option<Found>> {
    let mut baud = if chosen_fqbn == NANO_OLD { 57600 } else { 115200 };
    for i in 1..=8 {
        let pulse = Duration::from_millis(if i <= 4 { 20 } else { 150 });
        if let Some(f) = detect_at(o, baud, pulse)? {
            return Ok(Some(f));
        }
        baud = if baud == 115200 { 57600 } else { 115200 };
    }
    Ok(None)
}

// ---- the real serial port

pub struct Serial {
    pub port: String,
}

pub struct SerialLink(Box<dyn serialport::SerialPort>);

impl Opener for Serial {
    type L = SerialLink;
    fn open(&self, baud: u32) -> io::Result<SerialLink> {
        let mut p = serialport::new(&self.port, baud).timeout(Duration::from_millis(500)).open()?;
        p.write_data_terminal_ready(false)?;
        Ok(SerialLink(p))
    }
}

impl Link for SerialLink {
    fn reset(&mut self, pulse: Duration) -> io::Result<()> {
        self.0.write_data_terminal_ready(true)?;
        std::thread::sleep(pulse);
        self.0.write_data_terminal_ready(false)?;
        Ok(())
    }
    fn clear(&mut self) -> io::Result<()> {
        self.0.clear(serialport::ClearBuffer::All).map_err(io::Error::from)
    }
    fn write_all(&mut self, data: &[u8]) -> io::Result<()> {
        Write::write_all(&mut self.0, data)
    }
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match Read::read(&mut self.0, buf) {
            Err(e) if e.kind() == io::ErrorKind::TimedOut => Ok(0),
            r => r,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;

    /// A Nano that answers like its bootloader, but only at `baud` and only after a reset.
    struct FakeNano {
        baud: u32,
        opened: RefCell<Vec<u32>>,
    }

    struct FakeLink {
        answers: bool,
        reset: bool,
        out: VecDeque<u8>,
    }

    impl Opener for FakeNano {
        type L = FakeLink;
        fn open(&self, baud: u32) -> io::Result<FakeLink> {
            self.opened.borrow_mut().push(baud);
            Ok(FakeLink { answers: baud == self.baud, reset: false, out: VecDeque::new() })
        }
    }

    impl Link for FakeLink {
        fn reset(&mut self, _: Duration) -> io::Result<()> {
            self.reset = true;
            Ok(())
        }
        fn clear(&mut self) -> io::Result<()> {
            self.out.clear();
            Ok(())
        }
        fn write_all(&mut self, data: &[u8]) -> io::Result<()> {
            if !(self.answers && self.reset) {
                return Ok(());
            }
            let answer: &[u8] = match data {
                [GET_SYNC, CRC_EOP] => &[STK_INSYNC, STK_OK],
                [READ_SIGN, CRC_EOP] => &[STK_INSYNC, 0x1E, 0x95, 0x0F, STK_OK],
                [GET_PARAMETER, HW_VER, CRC_EOP] => &[STK_INSYNC, 3, STK_OK],
                [GET_PARAMETER, SW_MAJOR, CRC_EOP] => &[STK_INSYNC, 8, STK_OK],
                [GET_PARAMETER, SW_MINOR, CRC_EOP] => &[STK_INSYNC, 0, STK_OK],
                _ => &[],
            };
            self.out.extend(answer);
            Ok(())
        }
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let n = buf.len().min(self.out.len());
            for b in buf.iter_mut().take(n) {
                *b = self.out.pop_front().unwrap();
            }
            Ok(n)
        }
    }

    fn nano(baud: u32) -> FakeNano {
        FakeNano { baud, opened: RefCell::new(Vec::new()) }
    }

    #[test]
    fn new_bootloader_answers_at_115200() {
        let n = nano(115200);
        let f = detect(&n, NANO_OLD).unwrap().unwrap();
        assert_eq!(f, Found { baud: 115200, hw: 3, sw_major: 8, sw_minor: 0, signature: 0x1E950F });
        assert_eq!(f.fqbn(), NANO_NEW);
        assert_eq!(f.describe(), "ATmega328P, bootloader 8.0 at 115200 baud");
        // Started with the baud rate of the chosen (old) board type, then switched
        assert_eq!(*n.opened.borrow(), [57600, 115200]);
    }

    #[test]
    fn old_bootloader_answers_at_57600() {
        let n = nano(57600);
        let f = detect(&n, NANO_NEW).unwrap().unwrap();
        assert_eq!(f.fqbn(), NANO_OLD);
        assert_eq!(*n.opened.borrow(), [115200, 57600]);
    }

    #[test]
    fn nothing_answers_after_eight_tries() {
        let n = nano(0);
        assert_eq!(detect(&n, NANO_NEW).unwrap(), None);
        assert_eq!(*n.opened.borrow(), [115200, 57600, 115200, 57600, 115200, 57600, 115200, 57600]);
    }

    #[test]
    fn only_avr_nanos_are_checked() {
        assert!(applies_to("arduino:avr:nano"));
        assert!(applies_to("arduino:avr:nano:cpu=atmega328old"));
        assert!(!applies_to("arduino:avr:uno"));
        assert!(!applies_to("esp32:esp32:esp32"));
    }
}
