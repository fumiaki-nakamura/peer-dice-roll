import { createApp } from 'vue'
import { SoundLab } from './SoundLab'
import SoundLabPanel from './SoundLabPanel.vue'

/** 音の調整パネルを、アプリの画面とは別に画面へ出す。 */
export function mountSoundLab(params: ConstructorParameters<typeof SoundLab>[0]): SoundLab {
  const lab = new SoundLab(params)
  const root = document.createElement('div')
  document.body.append(root)
  createApp(SoundLabPanel, { lab }).mount(root)

  return lab
}
