// Illustrations from いらすとや (https://www.irasutoya.com/) the app shows. いらすとや keeps the copyright, so the
// repository holds only where each one lives: `vp run art` (tools/art.ts) downloads these into the git-ignored
// public/art. A commercial work may use 20 of them for free, a repeat counting once
// (https://www.irasutoya.com/p/terms.html): keep this list at 20 or fewer.
export const APP_ART = {
  // ガッツポーズを取って喜ぶ家族のイラスト
  arrived:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgRSCngtlPBwcS-ahI3KO-dnfG3Z_Maii_lRg5HqD5WKKS-k54ENc4XW2YElqJ-e_LZB86AIrngM-uo8HowVI9vwlYBAxovu9r_2a4qiEUsZ8btJJ2COAMkHMQQaVZ8JnzpIQNuJaeZBqzG/s800/pose_gutspose_family_set.png',
  // 締め切りのキャラクター
  deadline:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEhw3mf5rDyuGyGlJQZOvcNlA42Ap8lJu9P5mKl5t6JbYwwrlQKsvtLao_vZ0ZS2gDMoWqwPSTjZ7gxuTWS2pfKW9AalthsCfJbZ38pMv4QyhicCUI2vwSGD3tpMj0KtMF5wDwlWfyMj0qVh/s800/character_shimekiri.png',
  // 募金箱を持った女の子のイラスト
  donationBox:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEixY_zvHbM69S5_kNmY58e5xIT8FvvIQOArJc0UOxSRweGqMEStyQmyHvRCyNORpQTZtsrRl0L1R7MEOqRA6PH9GztULgBqsALRIb6e7iCH5lxWy_TsdVugxf4re3_yLoARcjC5Rj4xh5Y6/s800/bokin_girl.png',
  // 顔認証のイラスト
  face: 'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgGeI9TzUyshVZq9iobU3Pig2yQ39O89gVA5EXU7zBQKoiwBliNGzVTHFXolXb4psN0H15B4qoW2olcpHtlcnqSPOhoa-gIonyw15cLqquFEaPsAIbl3bW9DnwS1sjQjYJ3Y0_dQeQdhlzN/s800/camera_kao_ninshiki.png',
  // 指紋認証のイラスト（ディスプレイ下）
  fingerprint:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEiRpB0bKOK3uZmo1Amw4kfvQPYGEJ7JXAhCvBCr8f7-yi7CSYkzgE6aBrRrInnQgHWMONrCbvnyB_ghT8rxlF985xm8icsBSHj8PCSVWo1NP4SGbA7VTABmKD3-xzyr5gU038Axs5xRlM5-/s707/smartphone_shimon_ninsyou_screen.png',
  // 着替えを手伝う介護士のイラスト
  proxy:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgwTNnuGxn6OWeDnnImAZOVz1MNZDtJunWH0DyYqNPBgnr5Cs2GPOt8AIWTvYutELtEm-npsZ6WfdR5wvKmfRm97j2ukK56KfjZ2iBp6bRRMfhK3EoBTF6wTbjbXVFQ-NW1JOhbwUFNo_tx/s800/kaigo_kigae.png',
  // 安心しているお婆さんのイラスト
  relieved:
    'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEhORmdBLq8kJ1NNFiPFIvMXweq9OwWNPi7w2bTX-hWkqzSrTSwePHTQ60ZzsxkXPWkPia2HuqFXMC86mAYJLtRAvTA-9UoNnxnaG9RIJKghxFe2ZVMbQV_XP4aUHxkOTcBRkhEmnTjVA1M/s800/pose_anshin_obaasan.png',
} as const;

export type AppArt = keyof typeof APP_ART;
