package watch.shiro.plugin;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** A chosen download folder is tried before it is taken. */
public class FileManagerFolderTest {

  @Rule
  public final TemporaryFolder temp = new TemporaryFolder();

  @Test
  public void aFolderThatTakesFilesIsLeftAsItWas() throws IOException {
    File folder = temp.newFolder("downloads");
    assertTrue(FileManager.canWriteTo(folder));
    assertEquals(0, folder.list().length);
  }

  @Test
  public void aFolderThatTakesNoFileIsRefused() throws IOException {
    assertFalse("not there", FileManager.canWriteTo(new File(temp.getRoot(), "missing")));
    assertFalse("not a folder", FileManager.canWriteTo(temp.newFile("file")));
  }
}
